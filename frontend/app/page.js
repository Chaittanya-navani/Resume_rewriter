import Link from "next/link";
import Login from "@/components/LoginComponents";
import {
  ArrowUpRight,
  BadgeCheck,
  FileCheck2,
  Sparkles,
} from "lucide-react";

const benefits = [
  {
    icon: BadgeCheck,
    title: "ATS-ready by design",
    detail: "Clear structure that hiring systems can read.",
  },
  {
    icon: Sparkles,
    title: "AI, with your voice",
    detail: "Sharper language without losing your experience.",
  },
  {
    icon: FileCheck2,
    title: "Templates that fit",
    detail: "Give every application a professional finish.",
  },
];

export default function LoginPage() {
  return (
    <main className="grid min-h-dvh bg-card lg:grid-cols-2">
      <section className="relative hidden min-h-dvh overflow-hidden bg-gradient-to-br from-primary via-indigo-600 to-blue-500 px-12 py-10 text-white lg:flex lg:flex-col lg:justify-between xl:px-20">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-[0.13]"
          style={{
            backgroundImage:
              "linear-gradient(to right, white 1px, transparent 1px), linear-gradient(to bottom, white 1px, transparent 1px)",
            backgroundSize: "48px 48px",
          }}
        />
        <Link
          href="/"
          className="relative z-10 flex w-fit items-center gap-3 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          <span className="grid size-10 place-items-center rounded-xl bg-white/15">
            <Sparkles className="size-5" />
          </span>
          <span className="text-xl font-bold tracking-tight">VLink</span>
        </Link>
        <div className="relative z-10 max-w-xl py-12">
          <p className="mb-5 inline-flex items-center gap-2 rounded-full border border-white/25 bg-white/10 px-3 py-1.5 text-sm font-medium">
            <span className="size-1.5 rounded-full bg-emerald-300" />
            Your next role starts here
          </p>
          <h1 className="text-balance text-5xl font-semibold leading-[1.12] tracking-tight xl:text-6xl">
            A stronger story.
            <br />
            <span className="text-white/75">A clearer next step.</span>
          </h1>
          <p className="mt-6 max-w-lg text-base leading-7 text-white/80">
            Bring your experience into focus with thoughtful AI assistance and a
            resume that feels ready for what comes next.
          </p>
          <ul className="mt-10 flex flex-col gap-5">
            {benefits.map(({ icon: Icon, title, detail }) => (
              <li key={title} className="flex items-start gap-4">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-white/12">
                  <Icon className="size-5" />
                </span>
                <span>
                  <span className="block font-semibold">{title}</span>
                  <span className="mt-1 block text-sm text-white/75">
                    {detail}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </div>
        <div className="relative z-10 flex items-center justify-between text-sm text-white/70">
          <span>© {new Date().getFullYear()} VLink</span>
          <span className="flex items-center gap-1">
            Your work, presented well <ArrowUpRight className="size-4" />
          </span>
        </div>
      </section>
      <section className="flex min-h-dvh flex-col px-5 py-6 sm:px-10 lg:px-16 xl:px-24">
        <div className="flex items-center justify-between lg:hidden">
          <Link href="/" className="flex items-center gap-2 font-bold tracking-tight">
            <span className="grid size-9 place-items-center rounded-xl bg-gradient-to-br from-primary to-blue-500 text-white">
              <Sparkles className="size-4" />
            </span>
            VLink
          </Link>
          <span className="text-xs font-medium text-muted-foreground">
            RESUME ENHANCEMENT
          </span>
        </div>
        <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center py-10">
          <div className="mb-9">
            <p className="text-sm font-semibold text-primary">WELCOME BACK</p>
            <h2 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">
              Sign in to VLink
            </h2>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              Pick up where you left off and make your next application count.
            </p>
          </div>
          <Login />
          <p className="mt-8 text-center text-xs leading-5 text-muted-foreground">
            By continuing, you agree to use VLink responsibly and keep your
            account credentials private.
          </p>
        </div>
        <div className="mt-auto hidden items-center justify-between text-xs text-muted-foreground lg:flex">
          <span>Secure workspace</span>
          <span>Built for your next chapter</span>
        </div>
      </section>
    </main>
  );
}