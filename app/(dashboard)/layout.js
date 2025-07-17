"use client";
import Link from "next/link";
import {
  FileText,
  ScanSearch,
  Menu,
  User,
  LogOut,
  Home,
  Settings,
  MessageSquare,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import { useEffect, useState } from "react";
import { useRouter, usePathname } from "next/navigation";
import toast from "react-hot-toast";
import Image from "next/image";

const navItems = [
  {
    name: "Resume Rewrite",
    href: "/resume-rewrite",
    icon: FileText,
  },
  {
    name: "ATS",
    href: "/ats",
    icon: ScanSearch,
  },
];

export default function DashboardLayout({ children }) {
  const router = useRouter();
  const pathname = usePathname();
  const [userName, setUserName] = useState("User");

  useEffect(() => {
    const token = localStorage?.getItem("token");
    if (!token) {
      router.push("/");
    } else {
      const storedName = localStorage?.getItem("userName") || "User";
      setUserName(storedName);
    }
  }, [router]);

  const handleLogout = () => {
    localStorage.clear();
    toast.success("Logged out successfully");
    router.push("/");
  };

  return (
    <div className="flex min-h-screen bg-gradient-to-br from-blue-50 via-indigo-50 to-purple-50">
      <div className="hidden border-r bg-white/80 backdrop-blur-md w-64 shadow-sm lg:block">
        <div className="flex h-full flex-col">
          <div className="flex h-16 items-center px-4 py-6">
            <Link href="/dashboard" className="flex items-center gap-2">
              <div className="relative h-10 w-10">
                <Image
                  src="/logopng.png"
                  fill
                  className="object-contain"
                  alt=""
                />
              </div>
              <span className="text-xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-blue-600 to-indigo-600">
                Resume
              </span>
            </Link>
          </div>

          <div className="flex-1 overflow-auto py-4">
            <nav className="grid gap-1 px-2">
              {navItems.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-all ${
                    pathname === item.href
                      ? "bg-primary/10 text-primary font-semibold"
                      : "text-muted-foreground hover:bg-primary/5"
                  }`}
                >
                  <item.icon
                    className={`h-4 w-4 ${
                      pathname === item.href
                        ? "text-primary"
                        : "text-muted-foreground"
                    }`}
                  />
                  {item.name}
                </Link>
              ))}
            </nav>
          </div>

          <div className="border-t p-4">
            <Button
              size="sm"
              variant="default"
              className="w-full h-8 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700"
              onClick={handleLogout}
            >
              Logout
            </Button>
          </div>
        </div>
      </div>

      <main className="flex-1 overflow-auto p-4 md:p-6 lg:p-8">{children}</main>
    </div>
  );
}
