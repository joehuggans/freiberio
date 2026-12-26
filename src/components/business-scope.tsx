/**
 * @file Explain the supported business scope using the registration wording and the
 * statutory reference. This display does not determine individual eligibility.
 */

import { supportedAudience } from "@/lib/registration";
import { useLanguage } from "./language-provider";

export function BusinessScope() {
  const { t } = useLanguage();
  return (
    <p className="business-scope">
      {t(supportedAudience)}{" "}
      <a href="https://www.gesetze-im-internet.de/estg/__18.html" target="_blank" rel="noopener noreferrer" hrefLang="de">
        {t("Which activities qualify under § 18(1) no. 1 EStG? (in German)")}
      </a>
    </p>
  );
}
