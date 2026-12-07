import { Share } from "react-native";
import { SIGNUP_URL } from "../config";

/** Opens the phone's share sheet with the agent code and how to use it. */
export function shareCode(code: string) {
  void Share.share({ message: `When you sign up for Qrono at ${SIGNUP_URL}, choose “A Qrono field agent” and enter my code: ${code}` });
}
