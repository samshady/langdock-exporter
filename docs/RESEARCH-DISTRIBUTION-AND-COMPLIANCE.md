# Research: Store Publishing, Enterprise IT Policies, and Legal Compliance

Summary of distribution channels, enterprise browser governance (Microsoft 365 / Entra ID / Intune), blocking risks, and EU legal considerations for a local-first SaaS data exporter.

---

## 1. Browser Extension Store Comparison

| Store | Registration Cost | Visibility Modes | Review Timeline | Key Requirements & Gotchas |
| :--- | :--- | :--- | :--- | :--- |
| **Microsoft Edge Add-ons** | **Free** (Partner Center) | Public or **Hidden** (direct URL only) | Up to 7 business days | **Best channel for M365 / Entra ID enterprises.** Hidden listings auto-update via Microsoft CDN and work on pure Entra ID joined Windows devices (unlike self-hosted `.crx` files, which require on-prem AD or Hybrid join). |
| **Chrome Web Store (CWS)** | **$5 USD** one-time | Public, **Unlisted** (direct URL), Private (Google Workspace only) | Days to ~2 weeks | MV3 mandatory. Private mode requires Google Workspace (unusable for pure M365 orgs). New developer accounts show an Enhanced Safe Browsing caution banner for the first few months unless IT allowlists/force-installs the extension ID. |
| **Firefox Add-ons (AMO)** | **Free** (Mozilla Account) | Listed or **Unlisted** (signed `.xpi` for self-hosting) | Minutes to 24h (auto-sign + post-review) | Mandatory Mozilla signing even for unlisted `.xpi`. Reproducible **source code archive** with lockfiles required if bundled/minified. Since Nov 3, 2025, `browser_specific_settings.gecko.data_collection_permissions` is mandatory (`"required": ["none"]` for local-only). |

---

## 2. Passing Store Reviews Cleanly (Avoiding Rejections & Takedowns)

Clean, local-only AI chat exporters consistently pass CWS, Edge Add-ons, and AMO reviews when they adhere to five rules:

1. **100% Local Processing:** Zero remote backend, zero analytics/telemetry, zero outbound `fetch()` outside the target SaaS origins.
2. **Minimal Permissions:** Scope `host_permissions` strictly to `https://app.langdock.com/*` (and Langdock's Azure Blob host for file downloads). Never request `<all_urls>`, `*://*/*`, `cookies`, `webRequest`, or `debugger`.
3. **Single Purpose & Nominative Naming:**
   - Name: *"Data Exporter for Langdock"* or *"Chat Exporter for Langdock"* (never *"Langdock Exporter"*).
   - Use an original icon/brand and an explicit disclaimer (*"Independent tool, not affiliated with or endorsed by Langdock GmbH"*).
4. **Privacy Policy + Limited Use Declaration:** Publish a concise zero-collection Privacy Policy URL and accurately complete the store Privacy Practices dashboard (plus `data_collection_permissions: { required: ["none"] }` for Firefox).
5. **Reviewer Verification Pack:** Because Langdock sits behind enterprise SSO, include clear reviewer notes, screenshots, and a short screencast demonstrating the extension on an authenticated workspace so reviewers do not reject it as unverifiable. Shipping **unminified** readable JS (`minify: false`) also speeds up manual reviews.

---

## 3. Enterprise IT & Security Realities

- **Managed Browser Policies:** IT controls extensions via Intune/GPO (`ExtensionInstallBlocklist: ["*"]`, `ExtensionInstallAllowlist`, `ExtensionInstallForcelist`, and unified `ExtensionSettings` including `runtime_blocked_hosts` and `DeveloperToolsAvailability`).
- **Self-Hosted `.crx` Trap on Entra ID:** Microsoft Learn confirms self-hosted Edge extensions require on-prem AD or Entra Hybrid join and **do not work on pure Entra ID joined devices**. Use **Hidden Edge Add-ons + Intune allowlist** instead.
- **Heightened EDR Scrutiny:** Following Microsoft Defender Threat Intelligence's March 2026 alert on malicious AI chat-harvesting extensions (~900k installs), corporate security teams actively hunt unapproved AI extensions via Defender XDR and Purview DLP.
- **Recommended Internal Rollout Playbook:**
  1. Review the open-source, unminified, `GET`-only codebase with IT Security / DPO first.
  2. Position it explicitly as an **authorized local backup/export utility keeping company data within managed devices / OneDrive for Business / SharePoint**.
  3. Distribute via **Hidden Edge Add-ons** (and/or Unlisted CWS) + Intune `ExtensionInstallAllowlist`.

---

## 4. Technical Defenses vs. Same-Origin Extensions

| Technical Control | Blocks an `ISOLATED`-World MV3 Extension? | Mitigation |
| :--- | :--- | :--- |
| `HttpOnly` session cookies | **No** (browser attaches automatically on same-origin `fetch`) | Use `credentials: "same-origin"` |
| Page CSP (`nonce` + `strict-dynamic`) | **No** (isolated world uses extension CSP, unlike bookmarklets) | Keep logic in `ISOLATED` world + Side Panel |
| Cloudflare WAF & Rate Limiting | **Yes** if bulk requests fire rapidly | Sequential `RequestQueue`, 500-1500 ms jitter, `Retry-After` backoff |
| Unversioned internal API / Chat v2 churn | **Yes** (#1 practical breakage risk) | Modular adapters, Preflight self-test, raw JSON passthrough |
| Employer `runtime_blocked_hosts` | **Yes** (hard enterprise kill switch) | Coordinate with IT for allowlisting |

---

## 5. GDPR, EU Data Act, and Corporate DLP

- **Controller vs. Processor:** Under Langdock's DPA, the **employer** is the Data Controller and Langdock is the Data Processor. Corporate workspace chats and files are Controller Data (company work product), not personal consumer data.
- **GDPR Article 20 Limit:** Employees cannot rely on GDPR Art. 20 (Right to Data Portability) to exfiltrate company chats to personal hardware (Art. 20(4) excludes trade secrets / third-party rights; German *GeschGehG* and corporate DLP apply).
- **EU Data Act (in force since Sept 12, 2025):** Grants **the enterprise customer** SaaS switching and structured data export rights against cloud providers.
- **Compliance Design Rule:** Keep exported archives inside corporate-managed storage (managed laptop, OneDrive for Business, SharePoint), ship zero telemetry (minimizing German Works Council *BetrVG §87(1) Nr. 6* friction), and obtain IT/DPO sign-off before company-wide sharing.
