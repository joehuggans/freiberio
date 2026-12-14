import type {Metadata} from "next";
import {ResetAccountPassword} from "@/components/reset-account-password";

export const metadata: Metadata = {robots: {index: false, follow: false}, referrer: "no-referrer"};
export default function ResetPasswordPage() {
  return <ResetAccountPassword />;
}
