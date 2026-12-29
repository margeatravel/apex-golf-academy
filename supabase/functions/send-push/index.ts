import { createClient } from 'npm:@supabase/supabase-js@2.49.4';
import webpush from 'npm:web-push@3.6.7';

/**
 * Sends a phone notification to specific users. Called only by the database
 * (public.push_to_student) with the internal 'send_push' token; never a broadcast.
 */
const VAPID_SUBJECT = 'mailto:admin@margeagolfacademy.com';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

async function getKeys() {
  const read = () => admin.from('push_vapid_keys').select('public_key, private_key').maybeSingle();
  const { data, error } = await read();
  if (error) throw error;
  if (data) return data;
  const k = webpush.generateVAPIDKeys();
  await admin.from('push_vapid_keys').insert({ public_key: k.publicKey, private_key: k.privateKey });
  const { data: saved } = await read(); // whichever concurrent call won
  if (!saved) throw new Error('VAPID keys could not be stored');
  return saved;
}

Deno.serve(async (req) => {
  try {
    const { data: tok } = await admin.from('internal_cron_tokens').select('token').eq('name', 'send_push').maybeSingle();
    if (!tok?.token || req.headers.get('x-push-token') !== tok.token) return json({ error: 'Unauthorized' }, 401);

    const p = await req.json().catch(() => ({}));
    const keys = await getKeys();
    const ids = Array.isArray(p?.user_ids) ? p.user_ids.filter((x: unknown) => typeof x === 'string') : [];
    if (!ids.length) return json({ ok: true, total: 0, sent: 0 });

    const { data: subs, error } = await admin
      .from('push_subscriptions')
      .select('id, endpoint, p256dh, auth')
      .in('user_id', ids);
    if (error) throw error;

    const url = String(p.url || '/');
    const message = JSON.stringify({
      title: String(p.title || 'Margea Golf Academy').slice(0, 120),
      body: String(p.body || '').slice(0, 300),
      url: url.startsWith('/') && !url.startsWith('//') ? url : '/',
      tag: String(p.tag || crypto.randomUUID()),
    });

    let sent = 0;
    const stale: string[] = [];
    const failures: number[] = [];
    await Promise.all(
      (subs ?? []).map(async (s) => {
        try {
          await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, message, {
            vapidDetails: { subject: VAPID_SUBJECT, publicKey: keys.public_key, privateKey: keys.private_key },
            TTL: 86400,
            urgency: 'high',
          });
          sent++;
        } catch (err) {
          const e = err as { statusCode?: number; message?: string; body?: string };
          if (e.statusCode === 404 || e.statusCode === 410) stale.push(s.id);
          else {
            failures.push(e.statusCode ?? 0);
            console.error('[send-push] delivery failed', new URL(s.endpoint).host, e.statusCode, e.message, e.body);
          }
        }
      }),
    );
    if (stale.length) await admin.from('push_subscriptions').delete().in('id', stale);
    return json({ ok: true, total: subs?.length ?? 0, sent, removed: stale.length, failures });
  } catch (e) {
    console.error('[send-push] error', e);
    return json({ error: 'unexpected error' }, 500);
  }
});
