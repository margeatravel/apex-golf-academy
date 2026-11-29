import { useEffect, useState } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { Loader2, Lock, PlayCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import ApexBrand from '@/components/ApexBrand';
import { useAuth } from '@/contexts/AuthContext';
import { setPostAuthRedirect } from '@/lib/postAuthRedirect';

/**
 * Public page for a shared lesson link (/c/:token → /clase/:token).
 * Without login: thumbnail + 1-2 lines of notes, and a call to sign in / sign up.
 * Logged in with a completed profile: the whole lesson (notes + videos).
 * Access is decided server-side by the lesson-share edge function.
 */

interface Preview {
  student_first_name: string;
  coach_name: string;
  lesson_date: string | null;
  lesson_type: string | null;
  notes_snippet: string;
  video_count: number;
  thumbnail_url: string | null;
}
interface FullVideo {
  id: string;
  title: string;
  description: string | null;
  coach_feedback: string | null;
  next_steps: string | null;
  file_type?: string | null;
  file_url: string | null;
  thumbnail_url: string | null;
}
interface ShareResponse {
  access: 'login' | 'profile' | 'private' | 'full';
  preview: Preview;
  invite_code?: string | null;
  full?: { videos: FullVideo[] };
}

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
function fmtDate(d: string | null | undefined): string {
  // YYYY-MM-DD parsed as a local calendar date (no timezone shift).
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || ''));
  if (!m) return '';
  return `${Number(m[3])} de ${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
}

export default function SharedLesson() {
  const { token } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const { user, loading: authLoading } = useAuth();
  const [data, setData] = useState<ShareResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!token || authLoading) return;
    let cancelled = false;
    setLoading(true);
    (async () => {
      const { data: res, error: err } = await supabase.functions.invoke('lesson-share', { body: { token } });
      if (cancelled) return;
      if (err || !res || (res as any).error) {
        setError('Este link ya no está disponible.');
      } else {
        setData(res as ShareResponse);
        setError(null);
      }
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [token, authLoading, user?.id]);

  const here = `/clase/${token}`;
  const goAuth = (signup: boolean) => {
    setPostAuthRedirect(here);
    const code = data?.invite_code;
    navigate(signup && code ? `/auth?ref=${encodeURIComponent(code)}` : '/auth');
  };
  const goProfile = () => {
    setPostAuthRedirect(here);
    navigate('/onboarding');
  };

  if (loading || authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#0d1410]">
        <Loader2 className="h-8 w-8 animate-spin text-[#F0C040]" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#0d1410] text-[#F5F0E8] px-6 text-center">
        <h1 className="text-2xl font-semibold mb-2">Clase no disponible</h1>
        <p className="text-[#F5F0E8]/70 mb-6">{error ?? 'Este link ya no está disponible.'}</p>
        <Button asChild className="bg-[#4a7c59] hover:bg-[#4a7c59]/80">
          <Link to="/">Ir a Margea Golf Academy</Link>
        </Button>
      </div>
    );
  }

  const p = data.preview;
  const coachFirst = (p.coach_name || '').trim().split(/\s+/)[0];
  const heading = p.student_first_name ? `Clase de ${p.student_first_name}` : 'Clase de golf';
  const sub = [coachFirst ? `con Coach ${coachFirst}` : '', fmtDate(p.lesson_date)].filter(Boolean).join(' · ');

  return (
    <div className="min-h-screen bg-[#0d1410] text-[#F5F0E8]">
      <header className="px-4 py-3 border-b border-white/10 flex items-center justify-between">
        <Link to="/" className="flex items-center"><ApexBrand size="sm" /></Link>
        {!user && (
          <Button size="sm" variant="outline" className="border-white/20 text-[#F5F0E8] hover:bg-white/10" onClick={() => goAuth(false)}>
            Iniciar sesión
          </Button>
        )}
      </header>

      <main className="max-w-3xl mx-auto px-4 py-6 space-y-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold">{heading}</h1>
          {sub && <p className="text-sm text-[#F5F0E8]/70">{sub}</p>}
        </div>

        {data.access !== 'full' ? (
          <>
            <div className="relative rounded-2xl overflow-hidden bg-black border border-white/10 aspect-video">
              {p.thumbnail_url ? (
                <img src={p.thumbnail_url} alt={heading} className="w-full h-full object-cover opacity-80" />
              ) : (
                <div className="w-full h-full flex items-center justify-center bg-[#1a2e1f]"><ApexBrand size="sm" /></div>
              )}
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/30">
                <div className="h-14 w-14 rounded-full bg-black/60 backdrop-blur-sm flex items-center justify-center ring-1 ring-[#F0C040]/60">
                  <Lock className="h-6 w-6 text-[#F0C040]" />
                </div>
                {p.video_count > 0 && (
                  <span className="text-xs text-white/90">{p.video_count} video{p.video_count === 1 ? '' : 's'} de la clase</span>
                )}
              </div>
            </div>

            {p.notes_snippet && (
              <div className="rounded-xl border border-[#F0C040]/25 bg-white/5 p-4">
                <p className="text-xs uppercase tracking-wider text-[#F0C040] mb-1">Notas del Coach</p>
                <p className="text-[#F5F0E8]/90 leading-relaxed">{p.notes_snippet}</p>
              </div>
            )}

            <div className="rounded-xl bg-[#4a7c59]/15 border border-[#4a7c59]/40 p-4 space-y-3 text-center">
              {data.access === 'private' ? (
                <>
                  <p className="text-sm">Esta clase es privada. Solo {p.student_first_name || 'el alumno'} puede verla desde su cuenta.</p>
                  <button className="text-sm text-[#F5F0E8]/80 underline" onClick={async () => { setPostAuthRedirect(here); await supabase.auth.signOut(); navigate('/auth'); }}>
                    Entrar con otra cuenta
                  </button>
                </>
              ) : data.access === 'profile' ? (
                <>
                  <p className="text-sm">Completa tu perfil para ver la clase completa.</p>
                  <Button className="w-full bg-[#F0C040] hover:bg-[#F0C040]/90 text-[#0d1410] font-semibold" onClick={goProfile}>
                    Completar perfil
                  </Button>
                </>
              ) : (
                <>
                  <p className="text-sm">Entra a tu cuenta para ver los videos y todas las notas.</p>
                  <Button className="w-full bg-[#F0C040] hover:bg-[#F0C040]/90 text-[#0d1410] font-semibold" onClick={() => goAuth(false)}>
                    Iniciar sesión
                  </Button>
                  <button className="text-sm text-[#F5F0E8]/80 underline" onClick={() => goAuth(true)}>
                    Aún no tengo cuenta, crearla
                  </button>
                </>
              )}
            </div>
          </>
        ) : (
          <>
            {(() => {
              const vs = data.full?.videos || [];
              const shared = vs.length > 1 && vs.every((x) => (x.coach_feedback || x.description || '') === (vs[0].coach_feedback || vs[0].description || '')) ? (vs[0].coach_feedback || vs[0].description) : null;
              return shared ? (
                <div className="rounded-xl border border-[#F0C040]/25 bg-white/5 p-4">
                  <p className="text-xs uppercase tracking-wider text-[#F0C040] mb-1">Notas del Coach</p>
                  <p className="text-[#F5F0E8]/90 leading-relaxed whitespace-pre-line">{shared}</p>
                </div>
              ) : null;
            })()}
            {(data.full?.videos || []).map((v, _i, all) => (
              <section key={v.id} className="space-y-2">
                <div className="rounded-2xl overflow-hidden bg-black border border-white/10">
                  {v.file_url && v.file_type === 'image' ? (
                    <img src={v.file_url} alt={v.title || 'Foto de la clase'} className="w-full h-auto max-h-[80vh] object-contain bg-black" loading="lazy" />
                  ) : v.file_url ? (
                    <video controls playsInline preload="metadata" className="w-full h-auto max-h-[80vh] bg-black" src={v.file_url} poster={v.thumbnail_url || undefined} />
                  ) : (
                    <div className="aspect-video flex items-center justify-center"><PlayCircle className="h-10 w-10 text-white/40" /></div>
                  )}
                </div>
                {v.title && <h2 className="font-semibold">{v.title}</h2>}
                {!(all.length > 1 && all.every((x) => (x.coach_feedback || x.description || '') === (all[0].coach_feedback || all[0].description || ''))) && (
                  <>
                    {v.coach_feedback && <p className="text-[#F5F0E8]/85 whitespace-pre-line">{v.coach_feedback}</p>}
                    {!v.coach_feedback && v.description && <p className="text-[#F5F0E8]/85 whitespace-pre-line">{v.description}</p>}
                  </>
                )}
                {v.next_steps && (
                  <p className="text-sm text-[#F5F0E8]/75 whitespace-pre-line"><span className="text-[#F0C040]">Siguientes pasos: </span>{v.next_steps}</p>
                )}
              </section>
            ))}
            <Button asChild variant="outline" className="w-full border-[#F0C040]/40 text-[#F5F0E8] hover:bg-white/10">
              <Link to="/videos">Ver todos mis videos</Link>
            </Button>
            {!(data.full?.videos || []).length && (
              <p className="text-[#F5F0E8]/70">Esta clase todavía no tiene videos.</p>
            )}
          </>
        )}
      </main>
    </div>
  );
}
