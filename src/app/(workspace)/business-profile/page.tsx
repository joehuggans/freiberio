/**
 * @file Select the details section of the shared profile form. ProfilePage preserves
 * this destination during sign-in.
 */

import { ProfilePage } from "@/components/workspace-page";

export default function Page() {
  return <ProfilePage section="details" />;
}
