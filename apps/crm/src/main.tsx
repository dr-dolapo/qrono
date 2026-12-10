import "@fontsource-variable/inter";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Navigate, Outlet, RouterProvider, createBrowserRouter } from "react-router";
import { Toaster } from "sonner";
import { AuthProvider, RequireLogin, useAuth } from "./auth";
import { ForgotPassword, Login, SetPassword } from "./pages/AuthPages";
import { Dashboard } from "./pages/Dashboard";
import { Me } from "./pages/Me";
import { NewProspect } from "./pages/NewProspect";
import { ProspectDetail } from "./pages/ProspectDetail";
import { Prospects } from "./pages/Prospects";
import { Team } from "./pages/Team";
import { Claims } from "./pages/Claims";
import { Commission } from "./pages/Commission";
import { Enterprise } from "./pages/Enterprise";
import { Pool } from "./pages/Pool";
import { Reports } from "./pages/Reports";
import "./styles.css";

function GuestOnly({ children }: { children: React.ReactNode }) {
  const { me } = useAuth();
  if (me === undefined) return <div className="page-loading" aria-busy="true" />;
  return me ? <Navigate to="/" replace /> : <>{children}</>;
}

const signedIn = (page: React.ReactNode) => <RequireLogin>{page}</RequireLogin>;

const router = createBrowserRouter([
  {
    element: (
      <AuthProvider>
        <Outlet />
      </AuthProvider>
    ),
    children: [
      { path: "/login", element: <GuestOnly><Login /></GuestOnly> },
      { path: "/forgot-password", element: <ForgotPassword /> },
      { path: "/set-password", element: <SetPassword /> },
      { path: "/", element: signedIn(<Dashboard />) },
      { path: "/prospects", element: signedIn(<Prospects />) },
      { path: "/prospects/new", element: signedIn(<NewProspect />) },
      { path: "/prospects/:id", element: signedIn(<ProspectDetail />) },
      { path: "/team", element: signedIn(<Team />) },
      { path: "/claims", element: signedIn(<Claims />) },
      { path: "/commission", element: signedIn(<Commission />) },
      { path: "/pool", element: signedIn(<Pool />) },
      { path: "/reports", element: signedIn(<Reports />) },
      { path: "/enterprise", element: signedIn(<Enterprise />) },
      { path: "/me", element: signedIn(<Me />) },
      { path: "*", element: <Navigate to="/" replace /> },
    ],
  },
]);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RouterProvider router={router} />
    <Toaster position="top-center" richColors />
  </StrictMode>,
);
