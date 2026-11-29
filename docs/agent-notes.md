# Praktiska anteckningar för agenter

Reglerna står i [`AGENTS.md`](../AGENTS.md). Här står det som har lärts under arbetet och som annars är
lätt att trampa fel på. Håll den kort och uppdatera den när något nytt lärs.

## Arbetssätt med ägaren

- Ägaren skriver på svenska och svarar på svenska. PR-titlar och PR-texter är på engelska (AGENTS.md).
- En liten PR i taget. Vänta på "den är mergad" innan nästa PR i samma kedja påbörjas. Ägaren mergar själv.
- Titeln får vara högst 72 tecken **inklusive** kravid, t.ex. `… (KK-20)`. Räkna efter att kravid är tillagt.
- Följ upp kravstatus i issue #43 när ett krav blir helt uppfyllt.
- `pr-size` räknar både tillagda och borttagna rader. Att ta bort en funktion med tester blir därför snabbt
  över 400. Dela upp efter lager (UI → API → adapter och migrering → domän), som för #243.
- PR-stackar (ägarens val 2026-11-27): varje PR grenas från den förra och har den som bas, med auto-merge
  (squash) när basen blivit `main`. Efter en squash-merge ger `git merge origin/main` add/add-konflikter i
  filerna som den mergade PR:en lade till. Kontrollera att `main` har samma innehåll som den mergade grenen
  (`git diff origin/<gren> origin/main`), ta sedan grenens version (`git checkout --ours`) och för vidare uppåt.
- När ägaren säger "nästa issue" eller `/nasta-issue`: följ skillen `.claude/skills/nasta-issue/SKILL.md`. Den väljer
  nästa arbetspaket ur etappens checklista (i dag #241) och gör en PR i taget.
- Nya önskemål som saknas i kraven läggs först in i `plans/kronkoll/requirements.json` (nästa lediga KK-nummer),
  sedan i `plan.json`, och planen byggs om innan koden skrivs.

## Kontroller innan push

```bash
pnpm lint
pnpm typecheck
pnpm exec tsc -p tsconfig.json   # rotens tsconfig: scripts/, som pnpm typecheck inte täcker
pnpm architecture
pnpm --filter @kronkoll/<paket> test:coverage
```

- Kör `test:coverage` **ett paket i taget** (`domain`, `adapter-d1`, `adapter-enablebanking`, `adapter-webpush`, `api`, `web`).
  När alla körs parallellt på ägarens dator får några web- och adapter-d1-tester ibland timeout. Det är
  belastning, inte fel i koden.
- Täckningskravet är 90 % per paket, även grenar. `adapter-d1` ligger nära gränsen för grenar.
- Planen kontrolleras och byggs med reqplan: `check`, `build` och `build --mode prototype` på
  `plans/kronkoll/plan.json`. HTML-filerna räknas inte i PR-storleken.
- `requirements.json` går att skriva om med `json.dumps(..., ensure_ascii=False, indent=2)` utan diffbrus, men
  `plan.json` är handformaterad. Redigera den som text, annars ändras tusentals rader. En post i `verification`
  med `satisfies` räknas som täckning i `check`.
- gitleaks (`secret-scan`) regel `generic-api-key` slår till på fältnamn som `auth`, `key`, `secret` och
  `token` följt av en slumpig sträng, även för publicerade exempelvärden i tester (RFC-vektorer). Döp om fältet
  i stället för att lägga till rader i `.gitleaksignore`. Lokalt: `gitleaks git --log-opts="origin/main..HEAD"`.

## Mutationstest (Stryker)

- `pnpm --filter @kronkoll/domain test:mutation` kör allt (cirka 4 minuter). Lägg till `--incremental` för att
  bara köra om det som ändrats sedan förra körningen (`reports/stryker-incremental.json`).
- Stryker 10 kräver Node `^22.18` eller `>=24.11`, och `.npmrc` har `engine-strict`. Äldre Node 24 lokalt
  stoppar `pnpm install`. Använd Node enligt `.nvmrc`.
- Inkrementellt läge testar inte om **statiska mutanter** (data på modulnivå, t.ex. kategorimallen) när bara
  testerna ändras. Kör med `--incremental --force` för det riktiga värdet. Det gör den nattliga körningen.
- Överlevande mutanter dödas med tester, inte med `// Stryker disable`. Felmeddelanden testas med texten,
  t.ex. `toThrow("Ogiltigt belopp")`, inte bara `toThrow(RangeError)`.

- E2E i molnsessioner (Claude Code på webben): Playwrights egen webbläsare saknas där, men Chromium finns i
  `/opt/pw-browsers/chromium`. Kör med en tillfällig config utanför git som sätter
  `launchOptions.executablePath` till den sökvägen. Testet `pwa.spec.ts` (installerbarhet) fallerar där med
  `in-incognito`, vilket beror på miljön och inte på koden. Configen ligger i `apps/web/e2e/playwright.config.ts`
  och har `webServer.cwd: ".."`, så en kopia i scratchpad måste sätta `webServer.cwd` och `testDir` till
  absoluta sökvägar, annars hittar `pnpm preview` inte webbpaketet.

## Integrationstester (Workers-miljön)

- `pnpm --filter @kronkoll/api test:integration` kör den riktiga API-workern i workerd med en migrerad lokal D1
  (`apps/api/integration/`, `vitest.integration.config.ts`). Är en egen grind i CI (`integration`).
- `@cloudflare/vitest-pool-workers` stöder inte Vitest 5. Paketet har bytt namn till `@cloudflare/vitest-plugin`
  med samma API. Använd det.
- `cloudflare:test` och `cloudflare:workers` finns bara i runtime. De är tillagda som `builtInModules` i
  `.dependency-cruiser.json`, annars faller `pnpm architecture`.
- Workern körs i samma isolat som testerna, så `vi.spyOn(globalThis, "fetch")` stubbar även workerns anrop.

## E2E (Playwright)

- `pnpm --filter @kronkoll/web test:e2e` bygger webben, startar `wrangler pages dev` (samma `_headers` och CSP
  som i drift) och kör `apps/web/e2e/` i Chromium med Pixel 7-viewport (R-7). Är en egen grind i CI (`e2e`).
- Access och banken går inte att nå lokalt, så `/api/*` besvaras av `e2e/fake-api.ts` med påhittad data och
  ett litet tillstånd per test. Nya vyer behöver nya svar där, i samma form som det riktiga API:t.
- Första gången: `pnpm --filter @kronkoll/web exec playwright install chromium`. `pnpm` måste finnas i PATH,
  eftersom webbservern startas med `pnpm preview` (`corepack enable` räcker).
- Lokalt återanvänder Playwright en server som redan lyssnar på port 8788 (`reuseExistingServer`), även en från
  en annan worktree. Då testas fel bygge. Sätt `CI=1` när flera sessioner kör E2E samtidigt.
- Transaktionslistan är grupperad per dag med nästlade `<li>`. Filtrera bort dagens rubrik för att få en rad.
- `e2e/a11y.spec.ts` kör axe (WCAG 2.1 A och AA) på huvudvyerna i ljust och mörkt läge via
  `emulateMedia({ colorScheme })`. En ny vy läggs till i `VIEWS`, och fake-API:t måste svara på alla dess
  anrop: testet kräver att ingen `role="alert"` syns, så att axe granskar riktigt innehåll.
- `e2e/lighthouse.spec.ts` kör Lighthouse (mobil, simulerad strypning) på `/` och `/transaktioner`. Lighthouse
  öppnar en egen flik via CDP-porten i en `launchPersistentContext`, och fake-API:t läggs på hela kontexten.
  Krav: tillgänglighet och bästa praxis 100, prestanda ≥ 90. Lighthouse 13 saknar PWA-kategori; installbarheten
  (KK-25-A) kontrolleras i `e2e/pwa.spec.ts` med Chromiums `Page.getInstallabilityErrors` via CDP.

## PWA och service worker

- Egen liten service worker utan beroenden (ägarens val 2026-11-04, i stället för vite-plugin-pwa). Logiken
  finns i `apps/web/src/sw/shell.ts` med tester, och `src/sw/sw.ts` byggs av Vite till `/sw.js` utan hash.
  sw.js får inte innehålla `import`, eftersom den registreras som klassiskt skript.
- Service workern rör aldrig `/cdn-cgi/` och sparar aldrig en omdirigering (Access-inloggningen). Av API:t
  sparas bara `GET /api/overview`, med tidsstämpel, och den visas utan nät i högst 24 h (KK-25-B). Äldre
  kopior tas bort varje gång appen öppnas. Ska fler vyer fungera offline läggs de i `OFFLINE_DATA`.
- I E2E är service workers avstängda (`serviceWorkers: "block"`), eftersom sidans `page.route` inte ser
  service workerns anrop. `pwa.spec.ts` slår på dem och lägger fake-API:t på kontexten. Playwrights routes
  svarar även i offline-läge, så testet tar bort dem (`unrouteAll`) innan det går offline.
- Manifestet länkas med `crossorigin="use-credentials"`, annars hämtas det utan Access-cookie och stoppas.
- Ikonerna ritas från `public/icons/icon.svg` med `node scripts/icons.ts` i `apps/web`.

## Designsystemet (M5, #244)

- Nya komponenter finns i `apps/web/src/ui/` och stilen i `styles/ui.css`. Klasserna börjar med `ui-` och
  påverkar inte de gamla vyerna. Färger och mått kommer bara från `tokens.css`, och nya färgpar läggs till i
  `contrast.test.ts`.
- `/_design` visar alla tokens och komponenter. Sidan finns bara i utvecklingsläget (`import.meta.env.DEV` i
  `App.tsx`), och ett E2E-test kontrollerar att den saknas i produktionsbygget. Därför kör E2E inte axe på den.
  Kör axe mot dev-servern med en tillfällig spec utanför git när komponenterna ändras.
- De gamla vyernas regler för `main h2`, `main ul` och `button` slår igenom på nya element. Nollställ det som
  behövs i `ui-`-klassen (se `.ui-heading` och `main ul.ui-list`).
- Notiser (`toast.tsx`, KK-64) visas upptill. En bekräftelse kan ha knappen Ångra, så läs meddelandet med
  `getByRole("status").querySelector("p")` (enhetstest) eller `.locator("p")` (E2E), inte hela notisens text.
  a11y-testet kräver att ingen `role="alert"` syns, så fel som hör till en vy visas där och inte som notis.
- Gester (svep mellan flikar) testas i E2E med riktiga pekhändelser via CDP (`Input.dispatchTouchEvent`,
  se `drag` i `e2e/navigation.spec.ts`). Syntetiska händelser med `dispatchEvent` går förbi webbläsarens
  gesthantering och missar t.ex. att `touch-action` inte gäller eller att webbläsaren skickar `pointercancel`.
- Med `touch-action: pan-y` tar webbläsaren över lodräta drag och skickar `pointercancel`. En lodrät gest måste
  därför använda touch-händelser med en icke-passiv lyssnare, inte pekarhändelser. Dra för att synka byggdes så
  men ströks av ägaren 2026-11-28 (KK-63-D): synkikonen räcker.
- `styles/css-syntax.test.ts` kontrollerar att varje CSS-fil har balanserade klamrar. En saknad `}` efter en
  konfliktlösning gjorde att resten av `ui.css` tolkades som nästlad CSS och slutade gälla.
- jsdom saknar `HTMLDialogElement.showModal`, `IntersectionObserver`, `matchMedia` och `Element.animate`.
  Testerna stubbar dem själva, och komponenterna fungerar utan dem.
- `formatSek` använder hårda mellanslag. Jämför text med `.replace(/\s/gu, " ")` eller ett regex med `\s`.
- Kort tonar in (`ui-enter`). axe mätte kontrasten mitt i animationen och fällde en Chip med 4,05:1 (#257), så
  `a11y.spec.ts` väntar nu på att ändliga animationer är klara. Samma sak gäller en egen axe-körning.
- Diagram ritas i sitt slutläge, och animationen från noll körs ovanpå med Web Animations API. Inline-stilar
  i SVG behövs därför inte, och CSP:n stoppar ingenting.

## Transaktioner i ny design (#253)

- Listan hämtar `GET /api/transactions/pending` för gruppen Preliminärt (följer kontofiltret) och `?status=booked` för dagarna
  under. Gruppen och status-filtret försvinner vid sökning, Visa dolda, Bara okategoriserade och kategorifilter, så att träffarna
  är alla. Ett fel i hämtningen av gruppen döljer den bara.
- Kategorierna hämtas och ordnas i `transactions/categories.ts` (användarens ordning, huvudkategori följd av sina underkategorier).
  Ändra ordningen där, så följer kategorivalen, uppdelningen och regelformuläret med.
- Kategorivalet är `CategorySheet` (sök, senast använda överst, Gör alltid så). Uppdelningen (`SplitEditor`) görs bara från
  detaljsidan, inte från listraden.
- Rader i listan har en `.ui-row`-länk, men Skeleton har också `role="status"`. I E2E: sök notisen med
  `page.locator(".ui-toasts").getByRole("status")`, annars blir det flera träffar medan listan laddas om.
- `KnownAccountLink` och `LoanLink` på detaljsidan har fortfarande gamla klasser (`card`, `actions`) och är inte omgjorda.

## Översikten (#254, KK-60)

- Saldot räknas i webben av kontoraderna från `/api/overview` (`overview/balance.ts`): `booked_minor`, `available_minor` och `role`
  per konto, så Inkomst/Utgift och Buffert summeras var för sig. En sparad kopia från före #252 saknar de fälten och faller
  tillbaka på `balance_minor`. Valet Bokfört/Med preliminära sparas i `localStorage` (`kronkoll.balance`).
- `CountUp` räknar visuellt i ett `aria-hidden`-element och har slutvärdet i ett dolt. Enhetstester som läser vyns text ska ta bort
  `[aria-hidden=true]` först (se `text()` i `overview.test.tsx`), annars dubbleras beloppen. I E2E: matcha på delar av texten.

## Översiktens kort (#255, KK-61)

- Vilka kort som visas och i vilken ordning ligger i `settings.overview_cards` (JSON, migrering 0029) och normaliseras alltid av
  `normalizeCardLayout` i domänen: okända kort bort, kort som saknas sist och på. Tom lista är standard. `/api/overview` ger
  `cards`, och `PATCH /api/settings` tar `overview_cards`. Webben ritar bara kort i `BUILT_CARDS` (`overview/cards.ts`), så ett nytt
  kort läggs till där, i domänens `OVERVIEW_CARD_IDS` och i fake-API:t.
- Vyn Insikter är borttagen (PR 4). `startHistory` skickar en gammal `/insikter`-länk till Översikt. `GET /api/insights` finns kvar
  (med kontofilter) och delar `computeInsights` med översikten, men ingen vy använder den längre.

## Budget (#256, KK-66)

- Överst i Budget ligger `planner/BudgetChart.tsx`: ring (`DonutChart`) och en stapel per huvudkategori med Plan | Utfall. Raderna är länkar till
  Transaktioner filtrerade på kategorin. Den preliminära delen kommer som `pending_minor` per kategori från `/api/budgets/{period}` och är en del av
  `actual_minor`. Planeringsformuläret under (`PlannerView.tsx`) har fortfarande sina egna utfallsrader, eftersom de följer det som står i fältet.
- Bekräftelser i Budget (Ersätt, Ta bort) är `Dialog` och engångsperioderna `Switch`. När dialogen står uppe finns knappen bakom den kvar i jsdom, så
  tester söker inom dialogen. Toasten läses med `.ui-toasts`, eftersom Skeleton också har `role="status"` medan vyn laddas om efter sparande.

## Egna kommande poster (#260, KK-57)

- Tabellen `planned_items` (0030) och `/api/planned`. Matchningen mot bankens transaktioner (`plannedMatches`, `suggestLinks`) ligger i domänen:
  samma konto, belopp ±10 %, ±5 dagar och samma kategori eller text. Kopplingen frågar alltid först (ägarens svar), och en post gäller en gång.
- En post som har ett förslag räknas inte i saldot Med preliminära eller i Kommande dragningar, eftersom transaktionen redan är med
  (`plannedByAccount`). `/api/overview` ger `planned_minor` per konto och totalt, och `upcoming` har `planned` och `overdue`.
- I webben visas posterna i gruppen Preliminärt i Transaktioner (`planned/PlannedRows.tsx`) och läggs till i `PlannedSheet`. Alla tester som stubbar
  Transaktioner måste svara på `/api/planned`, annars räknas anropet som en sida. Fake-API:t har en försenad hyra och ett gym med förslag.
- Gör till kommande post på en återkommande dragning (KK-57-E) öppnar arket förifyllt, eftersom dragningen inte vet vilket konto den hör till.

## Kända konton (#249, KK-54)

- Byggt som lån (#257): `known_accounts` (namn, matchningstexter som JSON, kategori) och `transactions.known_account_id`/`known_account_source`
  (migrering 0028, `ON DELETE SET NULL` skrivet för hand). Domänen (`known-accounts.ts`) matchar med reglernas Innehåller-logik, så längsta
  texten vinner. Synken kopplar de senaste 60 dagarna, och att spara eller ta bort ett konto kopplar om hela historiken.
- `known_accounts.category_id` är nullable med `ON DELETE SET NULL`, så att en rensning av kategorier inte stoppas. Lånens `category_id`
  har inget sådant skydd, och en rensning av alla kategorier kan därför fallera om ett lån har en kategori (inte åtgärdat).
- Ett konto, en överföring: en transaktion kopplad till både lån och känt konto får lånets kategori, eftersom lånen kopplas sist.
- `adapter.candidates(null)` ger all historik. En `or(undefined, x)` i Drizzle tappar `undefined` och blir bara `x`, så bygg villkoret för hand.

## Cloudflare och D1: gränser som har orsakat riktiga fel

- **CPU-tid:** Workern får runt 10 ms CPU per anrop på gratisnivån. Gör dyra steg (normalisering av
  butiksnamn, regex) **en gång per transaktion**, aldrig en gång per regel och transaktion (se #140).
- **Högst 100 parametrar per D1-fråga.** Använd underfrågor (`IN (SELECT …)`) i stället för listor med id.
- **Drizzle i underfrågor:** `${tabell.id}` inne i en `sql`-underfråga blir okvalificerat (`"id"`) och kan
  jämföra fel tabell. Skriv tabellnamnen ut, t.ex. `accounts.connection_id = bank_connections.id`.
- **Kaskader:** att radera en koppling tar med konton, transaktioner och uppdelningar (`ON DELETE CASCADE`).
  Återhoppet efter BankID får därför **aldrig** radera en koppling som redan har varit aktiv (se #151).

## Skandias data (Enable Banking)

- Skandia skickar **ingen motpart**. Butiken står i meddelandet (`remittance_information`, sparas som
  `description`), t.ex. `LIDL188HOOR, STOCKHOLM` eller `AmazonMktplc*BT4W355R4, www.amazon.se`.
  Regler matchar därför på `ruleKey` (motparten, annars meddelandet normaliserat). Avstämningens fingeravtryck
  (`reconcile.ts`) gör likadant sedan #252, annars parades preliminära ihop med bokförda från andra butiker.
- En preliminär som bokförs släpper kategorin från en regel (`template` eller `learned`), så att `categorizeNew`
  sätter den igen på den bokförda texten (KK-56-B). Det görs i `transactionRepository.save`.
- Normaliseringen tar bort ort efter sista kommatecknet, ordernummer efter `*`, ord med siffror på flera
  ställen (koder) och delar av butiksnummer som sitter ihop med namnet. Se `packages/domain/src/normalize.ts`.
- Alla fyra konton har typen `checking`; två av dem hör till kort. Samtycket går ut 2027-05-01.
- Skandia skickar preliminära (PDNG) och sätter `booking_date` även på dem. Status är det enda som skiljer.
- Saldotypen (#252, KK-56-F): adaptern väljer bokfört före tillgängligt (`BALANCE_PREFERENCE`) och sparar typen i
  `accounts.balance_type` sedan 0025. **Skandia skickar CLBD för alla fyra kontona** (bekräftat av ägaren 2026-11-28),
  alltså bokfört saldo utan de preliminära. Disponibelt räknas därför som bokfört plus kontots preliminära.
  `accountBalances` räknar XPCD, ITAV och CLAV som att de preliminära redan är inräknade, och allt annat (även null) som bokfört.
- Första synken skickar `strategy=longest` på `GET /accounts/{id}/transactions` för längsta möjliga historik
  (KK-5-C). Ger det FAILED eller fler sidor än gränsen hämtas 90 dagar (`FIRST_SYNC_DAYS`) i stället.
- En hel synk tar runt 100 ms CPU (mätt med `wrangler tail kronkoll-api --format json`, fältet `cpuTime`),
  långt över 10 ms. Cloudflare har inte stoppat den hittills (R-3).
- Vill ägaren veta vilket konto-id som är vilket konto kör ägaren `SELECT id, COALESCE(nickname, display_name)
  FROM accounts` själv och svarar bara med id.
- Använd aldrig riktig bankdata i tester, loggar eller PR-texter (KK-13). Testtexter ska vara påhittade men
  i samma format.

## Ägarens miljö

- `wrangler` är inloggad i ägarens WSL, inte i agentens skal. Frågor mot produktionsdatabasen får ägaren köra,
  och de ska bara ge antal, aldrig banktext.
- Förhandsvisning av webben: `pnpm --filter @kronkoll/web build`, sedan `wrangler pages dev dist --port 8788`
  i `apps/web`. API:t finns inte där, så stubba `window.fetch` i sidan för att se en vy med data.
- Hemligheter (`EB_PRIVATE_KEY`, `EB_APP_ID`, `SESSION_ENC_KEY`, `VAPID_PRIVATE_KEY`) ligger i Cloudflare och i ägarens Bitwarden,
  aldrig i repot.

## Redigera filer

- Heredocs och `sed` med backslash eller `'` i SQL har gått sönder flera gånger, bland annat ett regex som
  tappade sina `\d`. Använd redigeringsverktyget för kod med backslash, och läs tillbaka raden efteråt.
- En del filer har CRLF (t.ex. `apps/web/src/toast.tsx`). Skript som skriver om en fil med LF gör hela filen till en
  ändring i diffen och i `pr-size`. Kontrollera med `git diff --stat --ignore-cr-at-eol` och behåll filens radslut.
- Windows PowerShell 5: `Get-Content`/`Set-Content` utan `-Encoding` förstör å, ä och ö i UTF-8-filer, och
  `-Encoding utf8` lägger till BOM. Använd redigeringsverktyget.
- PR-text till `gh pr create --body-file`: skriv filen utan BOM, t.ex. `[IO.File]::WriteAllText($p, $text,
  (New-Object Text.UTF8Encoding $false))`. Med BOM känner `pr-description` inte igen första rubriken.

## Öppna trådar

- Regler (#250, KK-58): en ny eller ändrad regel tillämpas direkt bakåt av API:t (`applied` i svaret), men bara
  där just den regeln vinner. Den inbyggda prioriteten (inlärd före mall, exakt före prefix före Innehåller)
  gör att en äldre prefixregel slår en ny Innehåller-regel. Det byts mot användarens ordning i #250 PR 2.
  `retroactive_candidates` är alltid 0 och finns kvar för appar i telefonens cache.
- Kategoriernas plats (`categories.position`, 0027, #251): null betyder "ordnas på namn, efter dem som har en plats". Första
  flytten i en lista (`moveCategory`, `POST /api/categories/{id}/move`) ger alla syskon platserna 0, 1, 2 …. Syskon är
  samma förälder och typ. Adaptern utelämnar en plats som saknas i stället för att ge null, så att raden också är en
  domänens `Category`. Webben ordnar med `sortCategories` och flyttar upp och ner med knappar i arket.
- Kontrollera utgångskoden på lint och typecheck. `pnpm -s typecheck | tail` döljer ett fel, eftersom `tail` lyckas. Kör
  `set -o pipefail` eller `echo $?` direkt efter kommandot. #316 gick röd i CI av det.
- Regelns plats (`category_rules.position`, 0024): lägst vinner. En ny egen regel får `MIN(position) - 1`, så
  platserna kan bli negativa tills `setOrder` skriver 0, 1, 2 … Mallregler och Räkna inte-regler har null.
  `ROW_NUMBER() OVER (…)` fungerar i D1-migreringar.

- Första riktiga förnyelsen av samtycket (#151): ett konto **utan IBAN** som får nytt uid av banken blir ett
  nytt konto. Matcha på namn och typ inom kopplingen om det händer.
- "Bara okategoriserade" i Transaktioner visar även okategoriserade insättningar, medan budgetens belopp bara
  räknar utbetalningar (#153).
- CSV-importen (#29, KK-10) ströks av ägaren 2026-11-04. Kontraktssviten för porten finns i
  `packages/domain/src/provider-contract.ts`, och en ny leverantör kör `runProviderContract` i sina tester
  (KK-14-B). Rester i koden: `provider = 'csv'` i databasens CHECK och i synken som hoppar över sådana
  kopplingar. De är ofarliga och kan tas bort i en egen PR med migrering.
- E2E för att koppla bank finns i `apps/web/e2e/connect.spec.ts` med påhittat API. Bankens sida ersätts av
  en 302 tillbaka till `/koppla/klar?code=c-1&state=s-1` (`FAKE_BANK` i fake-api.ts). Kvar för KK-15-B är
  E2E för sparmål, som byggs i M2.
- KK-39 Räknas inte bygger på `manual_transfer` från #120 (ägarens beslut 2026-11-04). Regler med
  `action = 'exclude'` är steg 4 i `classifyTransfers`, så de gäller hela historiken och omräkningen
  (`recomputeTransfers`) måste köras när en sådan regel sparas, ändras eller tas bort.
- Migrering 0006 var den första som bygger om en tabell. `drizzle-kit generate` skriver
  `PRAGMA foreign_keys=OFF` (D1 tillåter det inte) och kopierar nya kolumner från den gamla tabellen.
  Läs och rätta genererad SQL innan commit.
- En ny kolumn med CHECK (t.ex. `accounts.role`, 0021) får Drizzle att bygga om hela tabellen. För `accounts` raderar
  `DROP TABLE` alla transaktioner via kaskaden. Skriv i stället `ALTER TABLE … ADD … CONSTRAINT "namn" CHECK(…)` för hand
  och behåll snapshoten. `migratedDb({ before: "00xx_….sql" })` och `applyMigration` testar en migrering på gammal data.
