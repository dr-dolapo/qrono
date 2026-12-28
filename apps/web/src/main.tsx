import "@fontsource-variable/inter";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Navigate, Outlet, RouterProvider, createBrowserRouter } from "react-router";
import { AuthProvider } from "./auth/AuthContext";
import { GuestOnly, RequireAuth } from "./auth/guards";
import { CheckEmail } from "./pages/auth/CheckEmail";
import { ForgotPassword } from "./pages/auth/ForgotPassword";
import { LogIn } from "./pages/auth/LogIn";
import { ResetPassword } from "./pages/auth/ResetPassword";
import { SignUp } from "./pages/auth/SignUp";
import { VerifyEmail } from "./pages/auth/VerifyEmail";
import { Welcome } from "./pages/auth/Welcome";
import { PaymentReceived } from "./pages/PaymentReceived";
import { CommandCentre } from "./pages/CommandCentre";
import { EventEditor } from "./pages/events/EventEditor";
import { EventsList } from "./pages/events/EventsList";
import { NewEvent } from "./pages/events/NewEvent";
import { GuestView } from "./pages/GuestView";
import { Home } from "./pages/Home";
import { NotFound } from "./pages/NotFound";
import { CreateTeam } from "./pages/onboarding/CreateTeam";
import { InvitePage } from "./pages/team/InvitePage";
import { SettingsPage } from "./pages/settings/SettingsPage";
import { BillingPage } from "./pages/billing/BillingPage";
import { BillingReturn } from "./pages/billing/BillingReturn";
import { TeamPage } from "./pages/team/TeamPage";
import { WaitingPage } from "./pages/team/WaitingPage";
import "./styles.css";
import { Toaster } from "sonner";
import { TipProvider } from "./components/Tip";

function Root() {
  return (
    <AuthProvider>
      <Outlet />
    </AuthProvider>
  );
}

const router = createBrowserRouter([
  {
    element: <Root />,
    children: [
      { path: "/", element: <Home /> },

      // Accounts (web only — PRD §1.1)
      { path: "/signup", element: <GuestOnly><SignUp /></GuestOnly> },
      { path: "/login", element: <GuestOnly><LogIn /></GuestOnly> },
      { path: "/forgot-password", element: <ForgotPassword /> },
      { path: "/reset-password", element: <ResetPassword /> },
      { path: "/check-email", element: <CheckEmail /> },
      { path: "/verify-email", element: <VerifyEmail /> },
      // Church contacts whose team a sales agent set up choose their password here (PRD §12.4).
      { path: "/welcome", element: <Welcome /> },
      { path: "/payment-received", element: <PaymentReceived /> },
      { path: "/onboarding/team", element: <RequireAuth needsTeam={false}><CreateTeam /></RequireAuth> },

      // Planner & Admin area
      { path: "/admin", element: <RequireAuth><EventsList /></RequireAuth> },
      { path: "/admin/events/new", element: <RequireAuth><NewEvent /></RequireAuth> },
      { path: "/admin/events/:eventId", element: <RequireAuth><EventEditor /></RequireAuth> },
      { path: "/admin/people", element: <RequireAuth><TeamPage /></RequireAuth> },
      // The page was called Team before; keep old links working.
      { path: "/admin/team", element: <Navigate to="/admin/people" replace /> },
      { path: "/admin/settings", element: <RequireAuth><SettingsPage /></RequireAuth> },
      { path: "/admin/settings/:section", element: <RequireAuth><SettingsPage /></RequireAuth> },
      // Pricing & billing (PRD §11). Paystack sends payers back to /admin/billing/return.
      { path: "/admin/billing", element: <RequireAuth><BillingPage /></RequireAuth> },
      { path: "/admin/billing/return", element: <RequireAuth><BillingReturn /></RequireAuth> },

      // Team invitations (QR001, QR007)
      { path: "/invite/:token", element: <InvitePage /> },
      { path: "/waiting", element: <WaitingPage /> },

      // Command centre — desktop/laptop on an HDMI screen (Admins and Planners)
      { path: "/command/:eventId", element: <RequireAuth><CommandCentre /></RequireAuth> },
      // Guest view — personal link opened on a phone browser (QR044–QR046)
      { path: "/g/:token", element: <GuestView /> },
      { path: "*", element: <NotFound /> },
    ],
  },
]);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <TipProvider>
      <RouterProvider router={router} />
    </TipProvider>
    <Toaster theme="dark" position="bottom-right" toastOptions={{ className: "qrono-toast" }} />
  </StrictMode>,
);
