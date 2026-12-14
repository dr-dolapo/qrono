import "@fontsource-variable/inter";
import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { Navigate, Outlet, RouterProvider, createBrowserRouter } from "react-router";
import { AuthProvider, RequireStaff, useAuth } from "./auth";
import { AuthCard, Alert } from "./components";
import { Audit } from "./pages/Audit";
import { Home } from "./pages/Home";
import { ForgotPassword, SetPassword, SignIn, SignInCode, SignInSetup } from "./pages/SignIn";
import "./styles.css";

/** The Console can't be used at all: Access isn't set up, or the request didn't come through it. */
function Gate({ children }: { children: ReactNode }) {
  const { blocked } = useAuth();
  if (!blocked) return <>{children}</>;
  const title = blocked.code === "access_required" ? "Open the Console through Cloudflare Access" : "The Console isn't switched on yet";
  return (
    <AuthCard title={title}>
      <Alert kind="info">{blocked.message}</Alert>
    </AuthCard>
  );
}

function SignedOutOnly({ children }: { children: ReactNode }) {
  const { me } = useAuth();
  if (me === undefined) return <div className="page-loading" aria-busy="true" />;
  return me.stage === "full" ? <Navigate to="/" replace /> : <>{children}</>;
}

const staffOnly = (page: ReactNode) => <RequireStaff>{page}</RequireStaff>;

const router = createBrowserRouter([
  {
    element: (
      <AuthProvider>
        <Gate>
          <Outlet />
        </Gate>
      </AuthProvider>
    ),
    children: [
      { path: "/sign-in", element: <SignedOutOnly><SignIn /></SignedOutOnly> },
      { path: "/sign-in/code", element: <SignInCode /> },
      { path: "/sign-in/setup", element: <SignInSetup /> },
      { path: "/forgot-password", element: <ForgotPassword /> },
      { path: "/set-password", element: <SetPassword /> },
      { path: "/", element: staffOnly(<Home />) },
      { path: "/audit", element: staffOnly(<Audit />) },
      { path: "*", element: <Navigate to="/" replace /> },
    ],
  },
]);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
