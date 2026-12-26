/**
 * @file Select the dated tax settings through ProfilePage. See
 * src/lib/profile-history.ts for how reporting resolves earlier values.
 */

import { ProfilePage } from "@/components/workspace-page";

export default function Page() {
  return <ProfilePage section="tax" />;
}
