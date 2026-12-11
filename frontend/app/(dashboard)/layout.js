"use client";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FileText,
  Files,
  LogOut,
  Menu,
  Settings,
} from "lucide-react";
import toast from "react-hot-toast";
import { apiRequest, clearAuthSession } from "@/lib/apiClient.mjs";
import { ModelPreferenceProvider } from "@/components/ModelPreferenceProvider";
import LoadingComponent from "@/components/LoadingComponent";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";

const navigation = [
  { name: "Resume rewrite", href: "/resume-rewrite", icon: FileText },
  { name: "Resume templates", href: "/resume-templates", icon: Files },
  { name: "Settings", href: "/settings", icon: Settings },
];

function Brand({ compact = false }) {
  return (
    <Link
      href="/resume-rewrite"
      className="flex items-center gap-3 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      aria-label="VLink home"
    >
      <Image
        src="/vlink-logo.png"
        alt=""
        width={28}
        height={28}
        className="size-7 object-contain"
      />
      {!compact && (
        <span className="text-lg font-bold tracking-tight text-foreground">
          VLink
        </span>
      )}
    </Link>
  );
}

export default function DashboardLayout({ children }) {
  const router = useRouter();
  const pathname = usePathname();
  const [userName, setUserName] = useState("User");
  const [sessionValidated, setSessionValidated] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const sessionValidationRef = useRef(null);
  const currentPage =
    navigation.find((item) => item.href === pathname)?.name || "Workspace";

  useEffect(() => {
    let active = true;

    if (!sessionValidationRef.current) {
      sessionValidationRef.current = apiRequest("/api/auth/me");
    }

    sessionValidationRef.current
      .then((result) => {
        if (!active) return;
        if (typeof result?.user?.email !== "string" || !result.user.email) {
          clearAuthSession();
          router.replace("/");
          return;
        }

        const storedName = window.localStorage.getItem("userName");
        setUserName(storedName || result.user.email || "User");
        setSessionValidated(true);
      })
      .catch((error) => {
        if (!active || error?.status === 401) return;

        console.error("Session validation failed:", error);
        toast.error(
          error.message || "Unable to validate your session. Check your connection."
        );
        router.replace("/");
      });

    return () => {
      active = false;
    };
  }, [router]);

  const handleLogout = () => {
    clearAuthSession();
    toast.success("You have been signed out.");
    router.replace("/");
  };

  const sidebarLinks = (inDrawer = false) => (
    <nav aria-label="Main navigation" className="flex flex-col gap-1">
      {navigation.map(({ name, href, icon: Icon }) => {
        const active = pathname === href;
        return (
          <Link
            key={href}
            href={href}
            title={collapsed && !inDrawer ? name : undefined}
            aria-current={active ? "page" : undefined}
            data-testid={`nav-${href.slice(1)}`}
            onClick={() => setMobileOpen(false)}
            className={`group flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              active
                ? "bg-primary/10 text-primary"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            } ${collapsed && !inDrawer ? "justify-center px-2" : ""}`}
          >
            <Icon aria-hidden="true" className="size-[18px] shrink-0" />
            {(!collapsed || inDrawer) && <span>{name}</span>}
          </Link>
        );
      })}
    </nav>
  );

  if (!sessionValidated) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="flex min-h-dvh items-center justify-center bg-background"
      >
        <div className="rounded-xl border border-border bg-card p-5 shadow-card">
          <LoadingComponent />
        </div>
      </div>
    );
  }

  return (
    <ModelPreferenceProvider>
      <>
          <div className="flex min-h-dvh bg-background">
          <aside
            className={`hidden shrink-0 flex-col border-r border-border bg-card transition-[width] duration-200 lg:flex ${
              collapsed ? "w-[76px]" : "w-64"
            }`}
          >
            <div
              className={`flex h-[72px] items-center border-b border-border px-5 ${
                collapsed ? "justify-center" : "justify-between"
              }`}
            >
              <Brand compact={collapsed} />
            </div>
            <div className="flex-1 px-3 py-6">{sidebarLinks()}</div>
            <div className="border-t border-border p-3">
              <Button
                variant="ghost"
                className={`w-full justify-start text-muted-foreground hover:text-foreground ${
                  collapsed ? "justify-center px-0" : ""
                }`}
                onClick={() => setCollapsed((value) => !value)}
                aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                data-testid="sidebar-collapse"
              >
                {collapsed ? (
                  <ChevronRight className="size-4" />
                ) : (
                  <>
                    <ChevronLeft className="size-4" />
                    <span>Collapse</span>
                  </>
                )}
              </Button>
            </div>
          </aside>

          <div className="flex min-w-0 flex-1 flex-col">
            <header className="sticky top-0 z-30 flex h-[72px] items-center justify-between border-b border-border bg-card/95 px-4 backdrop-blur sm:px-6 lg:px-8">
              <div className="flex min-w-0 items-center gap-3">
                <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
                  <SheetTrigger asChild>
                    <Button
                      variant="outline"
                      size="icon"
                      className="lg:hidden"
                      aria-label="Open navigation"
                    >
                      <Menu className="size-4" />
                    </Button>
                  </SheetTrigger>
                  <SheetContent side="left" className="w-[min(20rem,85vw)] p-0">
                    <div className="flex h-[72px] items-center border-b border-border px-5">
                      <Brand />
                    </div>
                    <div className="p-4">{sidebarLinks(true)}</div>
                  </SheetContent>
                </Sheet>
                <div className="min-w-0">
                  <p className="hidden text-xs text-muted-foreground sm:block">
                    Workspace <span className="mx-1">/</span> {currentPage}
                  </p>
                  <h1 className="truncate text-base font-semibold text-foreground sm:mt-0.5">
                    {currentPage}
                  </h1>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className="hidden text-sm text-muted-foreground md:block">
                  {userName}
                </span>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      className="flex h-10 items-center gap-2 rounded-full px-2"
                      aria-label="Open user menu"
                      data-testid="user-menu"
                    >
                      <span className="grid size-8 place-items-center rounded-full bg-primary/10 text-xs font-semibold text-primary">
                        {(userName[0] || "U").toUpperCase()}
                      </span>
                      <ChevronDown className="size-4 text-muted-foreground" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-52">
                    <div className="px-2 py-1.5">
                      <p className="text-sm font-medium">{userName}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        Account
                      </p>
                    </div>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onSelect={() => router.push("/settings")}
                    >
                      <Settings className="mr-2 size-4" />
                      Settings
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() => setConfirmLogout(true)}
                      className="text-destructive focus:text-destructive"
                    >
                      <LogOut className="mr-2 size-4" />
                      Sign out
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </header>
            <main className="min-w-0 flex-1 px-4 py-6 sm:px-6 sm:py-8 lg:px-10">
              {children}
            </main>
          </div>
        </div>
        {confirmLogout && (
          <div
            className="fixed inset-0 z-50 grid place-items-center bg-slate-950/40 p-4"
            role="presentation"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) {
                setConfirmLogout(false);
              }
            }}
          >
            <section
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="logout-title"
              className="w-full max-w-sm rounded-2xl border border-border bg-card p-6 shadow-xl"
            >
              <h2 id="logout-title" className="text-lg font-semibold">
                Sign out of VLink?
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                You can sign back in any time to continue working on your
                resume.
              </p>
              <div className="mt-6 flex justify-end gap-2">
                <Button
                  variant="outline"
                  onClick={() => setConfirmLogout(false)}
                  data-testid="cancel-logout"
                >
                  Cancel
                </Button>
                <Button
                  variant="destructive"
                  onClick={handleLogout}
                  data-testid="confirm-logout"
                >
                  Sign out
                </Button>
              </div>
            </section>
          </div>
        )}
      </>
    </ModelPreferenceProvider>
  );
}
