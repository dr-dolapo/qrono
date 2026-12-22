import "@fontsource-variable/inter";
import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { Navigate, Outlet, RouterProvider, createBrowserRouter } from "react-router";
import { AuthProvider, RequireStaff, useAuth } from "./auth";
import { AuthCard, Alert } from "./components";
import { Audit } from "./pages/Audit";
import { CustomerEvent, CustomerEvents } from "./pages/Customer";
import { DataRequests } from "./pages/DataRequests";
import { Home } from "./pages/Home";
import { Numbers } from "./pages/Numbers";
import { Operations } from "./pages/Operations";
import { Payments } from "./pages/Payments";
import { Search } from "./pages/Search";
import { Staff } from "./pages/Staff";
import { Team, Teams } from "./pages/Teams";
import { User, Users } from "./pages/Users";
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
      { path: "/search", element: staffOnly(<Search />) },
      { path: "/teams", element: staffOnly(<Teams />) },
      { path: "/teams/:id", element: staffOnly(<Team />) },
      { path: "/users", element: staffOnly(<Users />) },
      { path: "/users/:id", element: staffOnly(<User />) },
      { path: "/payments", element: staffOnly(<Payments />) },
      { path: "/operations", element: staffOnly(<Operations />) },
      { path: "/teams/:id/customer", element: staffOnly(<CustomerEvents />) },
      { path: "/teams/:id/customer/events/:eventId", element: staffOnly(<CustomerEvent />) },
      { path: "/numbers", element: staffOnly(<Numbers />) },
      { path: "/data-requests", element: staffOnly(<DataRequests />) },
      { path: "/staff", element: staffOnly(<Staff />) },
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
