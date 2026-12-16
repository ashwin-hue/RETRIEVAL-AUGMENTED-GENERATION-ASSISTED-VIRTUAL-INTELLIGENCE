import { useEffect, useState } from "react";
import { AlertTriangle, X } from "lucide-react";
import { isSupabaseConfigured, supabase } from "../api/supabase";
import heroArt from "../assets/signin-hero.jpg";

function GoogleIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-8.97Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </svg>
  );
}

export function AuthView() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const searchParams = new URLSearchParams(window.location.search);
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const oauthError =
      searchParams.get("error_description") ||
      searchParams.get("error") ||
      hashParams.get("error_description") ||
      hashParams.get("error");
    if (oauthError) {
      setError(oauthError);
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  }, []);

  async function handleGoogleLogin() {
    setError("");
    if (!isSupabaseConfigured || !supabase) {
      setError(
        "Supabase environment variables (VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY) are missing."
      );
      return;
    }

    setLoading(true);
    try {
      const { error: oauthError } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: window.location.origin,
          queryParams: {
            prompt: "select_account",
          },
        },
      });
      if (oauthError) throw oauthError;
    } catch (err) {
      setError(
        err?.message || "Unable to start Google sign-in. Verify Google OAuth is enabled in Supabase."
      );
      setLoading(false);
    }
  }

  return (
    <div className="auth-screen">
      <main className="auth-editorial-shell">
        <div className="auth-hero-frame">
          <img
            src={heroArt}
            alt="Scholars inspecting live retrieval metrics on a laptop surrounded by books and star charts"
            className="auth-hero-img"
            decoding="async"
          />
        </div>

        <section className="auth-footer-grid" aria-label="Sign in">
          <h1 className="auth-editorial-headline">
            Think with your files.
            <br />
            Talk to the source.
          </h1>

          <div className="auth-editorial-cta">
            <p className="auth-editorial-copy">
              Drop in your PDFs, talk out your questions in real time, and trace every answer back to the exact page.
            </p>

            {error ? (
              <div className="auth-inline-error" role="alert">
                <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                <span style={{ flex: 1 }}>{error}</span>
                <button
                  type="button"
                  className="auth-inline-error-close"
                  onClick={() => setError("")}
                  aria-label="Dismiss error"
                >
                  <X size={14} />
                </button>
              </div>
            ) : null}

            <button
              type="button"
              className="auth-pill-btn"
              onClick={handleGoogleLogin}
              disabled={loading}
            >
              <GoogleIcon />
              <span>{loading ? "Redirecting to Google..." : "Continue with Google"}</span>
            </button>
          </div>
        </section>
      </main>
    </div>
  );
}
