import { useQueryClient } from "@tanstack/react-query";
import { ChevronsUpDown, CalendarClock, Archive, HardDrive, LogOut, Monitor, Moon, ScrollText, Sun, UserRound } from "lucide-react";
import { useTheme } from "next-themes";
import type { ReactNode } from "react";
import { Link, useLocation } from "react-router";
import { api } from "@/api";
import { LogoMark } from "@/components/logo";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { initials } from "@/lib/helpers";

export type Me = { id: string; name: string; email: string };

const nav = [
  { to: "/plans", label: "Plans", icon: CalendarClock },
  { to: "/backups", label: "Backups", icon: Archive },
  { to: "/storages", label: "Storages", icon: HardDrive },
  { to: "/activity", label: "Activity", icon: ScrollText },
];

const UserMenu = ({ user }: { user: Me }) => {
  const queryClient = useQueryClient();
  const { isMobile, setOpenMobile } = useSidebar();
  const { theme, setTheme } = useTheme();

  const logout = async () => {
    await api.logout.$post();
    // Not clear(): it drops the "status" query App is watching, so nothing refetches and the screen never swaps.
    await queryClient.refetchQueries({ queryKey: ["status"] }); // user is now null → login screen
    queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== "status" }); // forget the old user's data
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <SidebarMenuButton size="lg" className="data-[state=open]:bg-sidebar-accent">
          <span className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-sm text-primary">
            {initials(user.name)}
          </span>
          <div className="grid flex-1 text-left text-sm leading-tight">
            <span className="truncate font-medium">{user.name}</span>
            <span className="truncate text-xs text-muted-foreground">{user.email}</span>
          </div>
          <ChevronsUpDown className="ml-auto size-4" />
        </SidebarMenuButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-60" side={isMobile ? "bottom" : "right"} align="end" sideOffset={8}>
        <DropdownMenuItem asChild>
          <Link to="/account" onClick={() => setOpenMobile(false)}>
            <UserRound /> Account
          </Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel className="text-xs text-muted-foreground">Theme</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={theme} onValueChange={setTheme}>
            <DropdownMenuRadioItem value="light">
              <Sun /> Light
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="dark">
              <Moon /> Dark
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="system">
              <Monitor /> System
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={logout}>
          <LogOut /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

export const AppShell = ({ user, children }: { user: Me; children: ReactNode }) => {
  const { pathname } = useLocation();
  const title = nav.find((n) => pathname.startsWith(n.to))?.label ?? (pathname.startsWith("/account") ? "Account" : "");
  return (
    <SidebarProvider>
      <AppSidebar user={user} />
      <SidebarInset>
        <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4">
          <SidebarTrigger className="-ml-1" />
          <span className="text-sm font-medium">{title}</span>
        </header>
        <div className="mx-auto w-full max-w-5xl flex-1 p-4 md:p-8">{children}</div>
      </SidebarInset>
    </SidebarProvider>
  );
};

const AppSidebar = ({ user }: { user: Me }) => {
  const { pathname } = useLocation();
  const { setOpenMobile } = useSidebar();
  return (
    <Sidebar variant="inset">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild>
              <Link to="/plans">
                <LogoMark />
                <div className="grid text-left leading-tight">
                  <span className="font-heading font-semibold">Backuper</span>
                  <span className="text-xs text-muted-foreground">Self-hosted backups</span>
                </div>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              {nav.map((n) => (
                <SidebarMenuItem key={n.to}>
                  <SidebarMenuButton asChild isActive={pathname.startsWith(n.to)} tooltip={n.label}>
                    <Link to={n.to} onClick={() => setOpenMobile(false)}>
                      <n.icon />
                      <span>{n.label}</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <UserMenu user={user} />
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  );
};
