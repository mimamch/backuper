import { QueryCache, QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { ThemeProvider } from "next-themes";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { api, ApiError, call } from "@/api";
import { AppShell } from "@/components/app-shell";
import { Spinner } from "@/components/ui/spinner";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import "@/index.css";
import { AccountPage } from "@/pages/account";
import { ActivityPage } from "@/pages/activity";
import { LoginPage, SetupPage } from "@/pages/auth";
import { BackupsPage } from "@/pages/backups";
import { PlansPage } from "@/pages/plans";
import { StoragesPage } from "@/pages/storages";

const queryClient: QueryClient = new QueryClient({
  defaultOptions: { queries: { retry: false } },
  // A 401 anywhere means the login expired: re-check status, which swaps to the login screen.
  queryCache: new QueryCache({
    onError: (e) => {
      if (e instanceof ApiError && e.status === 401) queryClient.invalidateQueries({ queryKey: ["status"] });
    },
  }),
});

const App = () => {
  const { data, error } = useQuery({ queryKey: ["status"], queryFn: () => call(api.status.$get()) });
  if (error) return <p className="p-8 text-destructive">Cannot reach the server: {error.message}</p>;
  if (!data)
    return (
      <div className="flex min-h-svh items-center justify-center">
        <Spinner className="size-6 text-muted-foreground" />
      </div>
    );
  if (data.setupRequired) return <SetupPage />;
  if (!data.user) return <LoginPage />;

  return (
    <AppShell user={data.user}>
      <Routes>
        <Route path="/plans" element={<PlansPage />} />
        <Route path="/backups" element={<BackupsPage />} />
        <Route path="/storages" element={<StoragesPage />} />
        <Route path="/activity" element={<ActivityPage />} />
        <Route path="/account" element={<AccountPage user={data.user} />} />
        <Route path="*" element={<Navigate to="/plans" replace />} />
      </Routes>
    </AppShell>
  );
};

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <BrowserRouter>
            <App />
          </BrowserRouter>
          <Toaster richColors position="top-right" />
        </TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>
  </StrictMode>,
);
