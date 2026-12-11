"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Eye, EyeOff, LockKeyhole, Mail, ShieldCheck } from "lucide-react";
import { Button } from "./ui/button";
import { apiRequest } from "@/lib/apiClient.mjs";

export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [capsLockOn, setCapsLockOn] = useState(false);
  const [resetHint, setResetHint] = useState(false);
  const router = useRouter();

  const handleLogin = async (e) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const result = await apiRequest("/api/login", {
        method: "POST",
        auth: false,
        body: { email, password },
      });

      if (typeof result?.token !== "string" || !result.token) {
        console.error("Login API response did not include a valid token");
        throw new Error(
          "Login API returned a successful response without a token"
        );
      }

      window.localStorage.setItem("token", result.token);
      router.push("/resume-rewrite");
    } catch (loginError) {
      setError(
        loginError instanceof Error ? loginError.message : String(loginError)
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <form
      onSubmit={handleLogin}
      className="flex flex-col gap-5"
      aria-label="Sign in"
      data-testid="login-form"
    >
      <div className="flex flex-col gap-2">
        <label htmlFor="email" className="text-sm font-medium text-foreground">
          Email address
        </label>
        <div className="relative">
          <Mail
            aria-hidden="true"
            className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
            aria-invalid={Boolean(error)}
            data-testid="login-email"
            placeholder="you@company.com"
            className="h-12 w-full rounded-xl border border-input bg-card pl-11 pr-4 text-sm text-foreground shadow-sm transition placeholder:text-muted-foreground/70 hover:border-slate-300 focus:border-primary focus:outline-none focus:ring-4 focus:ring-primary/10"
          />
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-3">
          <label
            htmlFor="password"
            className="text-sm font-medium text-foreground"
          >
            Password
          </label>
          <button
            type="button"
            onClick={() => setResetHint((value) => !value)}
            className="rounded text-xs font-medium text-primary hover:text-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            data-testid="forgot-password"
          >
            Forgot password?
          </button>
        </div>
        <div className="relative">
          <LockKeyhole
            aria-hidden="true"
            className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <input
            id="password"
            name="password"
            type={showPassword ? "text" : "password"}
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            onKeyUp={(event) =>
              setCapsLockOn(event.getModifierState("CapsLock"))
            }
            onKeyDown={(event) =>
              setCapsLockOn(event.getModifierState("CapsLock"))
            }
            required
            aria-invalid={Boolean(error)}
            data-testid="login-password"
            placeholder="Enter your password"
            className="h-12 w-full rounded-xl border border-input bg-card pl-11 pr-12 text-sm text-foreground shadow-sm transition placeholder:text-muted-foreground/70 hover:border-slate-300 focus:border-primary focus:outline-none focus:ring-4 focus:ring-primary/10"
          />
          <button
            type="button"
            onClick={() => setShowPassword((value) => !value)}
            aria-label={showPassword ? "Hide password" : "Show password"}
            className="absolute right-3 top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
            data-testid="toggle-password"
          >
            {showPassword ? (
              <EyeOff className="size-4" />
            ) : (
              <Eye className="size-4" />
            )}
          </button>
        </div>
        {capsLockOn && (
          <p role="status" className="text-xs font-medium text-warning">
            Caps Lock is on.
          </p>
        )}
      </div>
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">
          Sign-in stays saved on this device until you sign out.
        </p>
        <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
          <ShieldCheck className="size-3.5 text-success" />
          Private and secure
        </span>
      </div>
      {resetHint && (
        <p
          role="status"
          className="rounded-xl border border-primary/15 bg-accent px-3.5 py-3 text-sm leading-5 text-accent-foreground"
        >
          Password resets are managed by your workspace administrator. Please
          contact them for help.
        </p>
      )}
      {error && (
        <div
          role="alert"
          aria-live="assertive"
          data-testid="login-error"
          className="rounded-xl border border-destructive/20 bg-destructive/5 px-4 py-3 text-sm leading-5 text-destructive"
        >
          {error}
        </div>
      )}
      <Button
        type="submit"
        disabled={loading}
        data-testid="login-submit"
        className="mt-1 h-12 w-full rounded-xl bg-primary text-sm font-semibold text-primary-foreground shadow-sm transition duration-150 hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-70"
      >
        {loading ? (
          <>
            <span className="mr-2 inline-block size-4 animate-spin rounded-full border-2 border-current border-r-transparent" />
            Signing in…
          </>
        ) : (
          "Sign in"
        )}
      </Button>
    </form>
  );
}
