"use client";

import { signIn } from "next-auth/react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Loader2 } from "lucide-react";

type OAuthButtonsProps = {
  callbackUrl?: string;
  disabled?: boolean;
};

export function OAuthButtons({ callbackUrl = "/dashboard", disabled }: OAuthButtonsProps) {
  const [loadingGoogle, setLoadingGoogle] = useState(false);

  const handleGoogleOAuth = async () => {
    setLoadingGoogle(true);
    try {
      await signIn("google", { callbackUrl });
    } finally {
      setLoadingGoogle(false);
    }
  };

  return (
    <div className="space-y-3">
      <Button
        type="button"
        variant="outline"
        disabled={disabled || loadingGoogle}
        onClick={handleGoogleOAuth}
        className="h-11 w-full border border-border bg-card text-foreground hover:bg-muted hover:text-foreground"
      >
        {loadingGoogle ? (
          <Loader2 className="h-4 w-4 animate-spin mr-2" />
        ) : (
          <GoogleIcon className="h-4 w-4 mr-2" />
        )}
        Continue with Google
      </Button>
    </div>
  );
}

function GoogleIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden>
      <path
        fill="#EA4335"
        d="M12 10.2v3.6h5.1c-.2 1.2-1.6 3.6-5.1 3.6-3.1 0-5.6-2.6-5.6-5.8S8.9 5.8 12 5.8c1.8 0 3 .8 3.7 1.4l2.5-2.4C16.8 3.4 14.6 2.5 12 2.5 6.9 2.5 2.7 6.7 2.7 11.8S6.9 21.1 12 21.1c6.9 0 8.5-4.8 8.5-7.3 0-.5 0-.9-.1-1.3H12z"
      />
    </svg>
  );
}

export function AuthDivider({ label = "or" }: { label?: string }) {
  return (
    <div className="relative my-6">
      <div className="absolute inset-0 flex items-center">
        <span className="w-full border-t border-border" />
      </div>
      <div className="relative flex justify-center text-xs uppercase">
        <span className="bg-card px-2 text-muted-foreground">{label}</span>
      </div>
    </div>
  );
}
