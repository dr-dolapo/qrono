import { useSearchParams } from "react-router";
import { Alert, AuthLayout } from "../components/Form";

/** Where Flutterwave sends people after paying an Enterprise invoice (PRD §11.6). */
export function PaymentReceived() {
  const [params] = useSearchParams();
  const cancelled = params.get("status") === "cancelled";
  return (
    <AuthLayout title={cancelled ? "Payment cancelled" : "Thank you"}>
      {cancelled ? (
        <Alert kind="info">Nothing was charged. You can pay any time from the link in your invoice email.</Alert>
      ) : (
        <Alert kind="success">
          We're confirming your payment with Flutterwave. Once it's through, every campus switches to Qrono Enterprise, usually within a few minutes. You'll get a receipt by email.
        </Alert>
      )}
    </AuthLayout>
  );
}
