import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Loader2 } from 'lucide-react';

/**
 * Public shareable link for the paid Swing Analysis (/analisis).
 * Wrapped in ProtectedRoute: a visitor without a session is sent to /auth
 * (sign up or log in) and the post-auth redirect brings them back here.
 * Once signed in we land on the dashboard and open the analysis sheet
 * hosted globally by VideoUploadFAB (pay with Stripe, then upload the video).
 */
export default function AnalysisLink() {
  const navigate = useNavigate();

  useEffect(() => {
    navigate('/dashboard', { replace: true });
    // Not cleared on unmount: this component unmounts as soon as we navigate,
    // and the sheet listener lives in the always-mounted VideoUploadFAB.
    setTimeout(() => window.dispatchEvent(new Event('open-video-analysis')), 600);
  }, [navigate]);

  return (
    <div className="flex items-center justify-center min-h-screen">
      <Loader2 className="h-8 w-8 animate-spin text-primary" />
    </div>
  );
}
