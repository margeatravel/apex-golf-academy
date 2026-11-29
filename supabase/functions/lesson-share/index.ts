// Public lesson share links (/c/:token).
// - Anyone: preview only (student first name, coach, date, 1-2 lines of notes, thumbnail).
// - The lesson's own student (or family parent / staff), logged in with a completed profile: full lesson.
// Video files are NEVER returned without login.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

function extractPath(urlOrPath: string | null | undefined, bucket: string): string | null {
  if (!urlOrPath) return null;
  const s = String(urlOrPath).trim();
  if (!s) return null;
  if (!/^https?:\/\//i.test(s)) {
    if (s.startsWith(`${bucket}/`)) return s.slice(bucket.length + 1);
    return null;
  }
  const re = new RegExp(`/storage/v1/object/(?:public|sign|authenticated)/${bucket}/([^?]+)`);
  const m = s.match(re);
  if (!m) return null;
  try { return decodeURIComponent(m[1]); } catch { return m[1]; }
}

function snippet(text: string | null | undefined, max = 160): string {
  if (!text) return '';
  const lines = String(text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 2);
  const s = lines.join(' · ');
  return s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  try {
    let token: string | null = null;
    if (req.method === 'GET') token = new URL(req.url).searchParams.get('token');
    else token = (await req.json().catch(() => ({})))?.token ?? null;
    if (!token || typeof token !== 'string' || !/^[a-f0-9]{16,64}$/i.test(token)) {
      return json({ error: 'invalid_token' }, 400);
    }

    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

    const { data: link } = await admin
      .from('lesson_share_links').select('lesson_id, revoked_at').eq('token', token).maybeSingle();
    if (!link || link.revoked_at) return json({ error: 'not_found' }, 404);

    const { data: lesson } = await admin
      .from('lessons')
      .select('id, lesson_date, lesson_time, lesson_type, student_id, coach_id')
      .eq('id', link.lesson_id).maybeSingle();
    if (!lesson) return json({ error: 'not_found' }, 404);

    const ids = [lesson.student_id, lesson.coach_id].filter(Boolean) as string[];
    const { data: people } = ids.length
      ? await admin.from('profiles').select('id, full_name').in('id', ids)
      : { data: [] as any[] };
    const nameOf = (id: string | null) => (people || []).find((p: any) => p.id === id)?.full_name || '';
    const studentFirst = String(nameOf(lesson.student_id)).trim().split(/\s+/)[0] || '';
    const coachName = String(nameOf(lesson.coach_id)).trim();

    const { data: videos } = await admin
      .from('videos')
      .select('id, title, description, coach_feedback, next_steps, file_url, file_type, thumbnail_url, created_at')
      .eq('lesson_id', lesson.id)
      .order('created_at', { ascending: true });
    const vids = videos || [];

    async function sign(url: string | null, seconds: number): Promise<string | null> {
      if (!url) return null;
      for (const bucket of ['lesson-videos', 'golf-media'] as const) {
        const path = extractPath(url, bucket);
        if (path) {
          const { data } = await admin.storage.from(bucket).createSignedUrl(path, seconds);
          return data?.signedUrl ?? null;
        }
      }
      return /^https?:\/\//i.test(url) ? url : null;
    }

    // Preview image: first video thumbnail, else the first photo itself.
    const firstThumb = vids.find((v: any) => v.thumbnail_url)?.thumbnail_url
      ?? vids.find((v: any) => v.file_type === 'image')?.file_url ?? null;
    // lessons.coach_notes holds admin/payment info ("Pending — $1,500 MXN owed"),
    // so it is NEVER shared. Only the per-video notes are.
    const notesSource = vids.find((v: any) => v.coach_feedback)?.coach_feedback || vids.find((v: any) => v.description)?.description || '';

    const preview = {
      student_first_name: studentFirst,
      coach_name: coachName,
      lesson_date: lesson.lesson_date,
      lesson_type: lesson.lesson_type,
      notes_snippet: snippet(notesSource),
      video_count: vids.length,
      // 7 days: WhatsApp fetches the image when the link is pasted and caches it.
      thumbnail_url: await sign(firstThumb, 60 * 60 * 24 * 7),
    };

    // Who is asking?
    const authHeader = req.headers.get('Authorization') || '';
    const jwt = authHeader.replace(/^Bearer\s+/i, '');
    // The link is an invitation for the lesson's OWN student to open it in
    // their account. Full lesson only for: that student, their family parent
    // (family_links), the lesson's Coach, or admin. Anyone else logged in: 'private'.
    let access: 'login' | 'profile' | 'private' | 'full' = 'login';
    if (jwt) {
      const { data: u } = await admin.auth.getUser(jwt);
      const user = u?.user;
      if (user) {
        const [{ data: prof }, { data: roles }] = await Promise.all([
          admin.from('profiles').select('onboarding_completed, onboarding_seen_at, full_name').eq('id', user.id).maybeSingle(),
          admin.from('user_roles').select('role').eq('user_id', user.id),
        ]);
        const roleSet = new Set((roles || []).map((r: any) => String(r.role)));
        // Admin (owner) or the lesson's own Coach; other coaches only see their students.
        const isStaffish = roleSet.has('admin') || (roleSet.has('coach') && user.id === lesson.coach_id);
        let isOwner = !!lesson.student_id && user.id === lesson.student_id;
        if (!isOwner && !isStaffish && lesson.student_id) {
          const { data: isParent } = await admin.rpc('is_family_parent_of', { _parent: user.id, _child: lesson.student_id });
          isOwner = isParent === true;
        }
        const profileDone = !!prof && (!!prof.onboarding_completed || !!prof.onboarding_seen_at) && !!String(prof.full_name || '').trim();
        if (isStaffish) access = 'full';
        else if (!isOwner) access = 'private';
        else access = profileDone ? 'full' : 'profile';
      }
    }

    if (access !== 'full') {
      // Signups are invite-only: hand the visitor the lesson coach's reusable
      // invite code so "Crear cuenta" works straight from the shared link.
      let invite_code: string | null = null;
      if (access === 'login' && lesson.coach_id) {
        const { data: inv } = await admin
          .from('student_invites')
          .select('code')
          .eq('inviter_id', lesson.coach_id)
          .eq('inviter_is_coach', true)
          .eq('is_reusable', true)
          .eq('status', 'pending')
          .gt('expires_at', new Date().toISOString())
          .order('expires_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        invite_code = inv?.code ?? null;
      }
      return json({ access, preview, invite_code });
    }

    const full = {
      videos: await Promise.all(vids.map(async (v: any) => ({
        id: v.id,
        title: v.title,
        description: v.description,
        coach_feedback: v.coach_feedback,
        next_steps: v.next_steps,
        file_type: v.file_type,
        file_url: await sign(v.file_url, 60 * 60),
        thumbnail_url: await sign(v.thumbnail_url, 60 * 60),
      }))),
    };
    return json({ access, preview, full });
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});
