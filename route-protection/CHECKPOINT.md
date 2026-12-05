# CityRoute-Routes-Checkpoint-2026-12-06

ოთხივე საგამოცდო მარშრუტის საბოლოო, გასწორებული ვერსია — ზუსტად ის, რაც 2026-12-06-ს
ატვირთულია cityroute.ge-ზე.

| | |
|---|---|
| Checkpoint | **CityRoute-Routes-Checkpoint-2026-12-06** |
| Git commit | `912eb8d` "Routes: final fixes for all four routes (GPS, arrow, Route 2 PIN 2 crossover)" |
| Git tag (ლოკალური, არ არის push-ული) | `routes-checkpoint-20261206` → 912eb8d |
| Branch (GitHub-ზე) | `release/routes-gps-fixes-20261206b` |
| საფუძველი | Production commit `1f6183d` (Trial მოხსნა უკვე Production-ზე იყო) |
| Lock | `route-protection/routes.lock.json` — 64 ფაილი, SHA-256 |
| ასლი | `route-protection/snapshot/` — ყველა დაცული ფაილის ზუსტი ასლი |

## Preview / Production მდგომარეობა (2026-12-06)

| | ბმული | სტატუსი |
|---|---|---|
| Production | https://cityroute.ge (www → 308 → cityroute.ge) | Ready — deployment `cityroute-pmbk97yya`, commit 912eb8d, 02:20 |
| Preview (branch) | https://cityroute-git-release-routes-gps-099c0a-gogas-projects-8280b2a8.vercel.app | Ready — Vercel-ის build release branch-იდან |
| Preview (CLI, იგივე კოდი) | https://cityroute-hplkm9l26-gogas-projects-8280b2a8.vercel.app | Ready |
| წინა Production (rollback) | cityroute-5cgybyjvi (commit 1f6183d, 2026-12-05 06:50) | Promote-ით დაბრუნება შესაძლებელია |

## რა შედის (მთავარი გასწორებები)
- მარშრუტი 2, PIN 2 → გამყოფი ზოლის გადაკვეთა (U-turn): ისარი აღარ რჩება 206°-ზე და აღარ ტრიალდება 180°-ით.
- ფინიშის U-turn ალაზნის გამყოფ ზოლზე (ხაზის გასწორება), off-road მონაკვეთები გასწორებული.
- Arrow: GPS-ის მიმართულება ბლოკავს არასწორ pass-ზე გადახტომას; pull-back სუსტ GPS-ზეც.
- GPS: 1.6–7 წმ ხარვეზების გადალახვა, matcher recovery ორივე რეჟიმში, legacy pass-over,
  progress guard (drift, გაჩერებისას spike).

## ტესტების შედეგები
| ტესტი | შედეგი |
|---|---|
| Realistic GPS simulation — 4 მარშრუტი × 2 trigger mode × 4 speed profile, seed 0 / 1000 / 2000 | **96/96 PASS** (32/32 ×3) — 0 missed / 0 duplicate / 0 early / 0 late |
| Route / arrow / camera ტესტები (release ვერსიაზე) | **80/80 PASS** |
| Route 2 PIN 2 crossover regression (ძველ კოდზე ვარდება, ახალზე გადის) | 4/4 PASS |
| TypeScript | PASS |
| Build | PASS |
| რეალური ტელეფონი რეალურ მანქანაში | **არ არის გამოცდილი** |

## დაცული ფაილები (34 + 30 ხმოვანი ფაილი)

| ფაილი | მარშრუტი | რა არის | bytes (LF) | SHA-256 (პირველი 16) |
|---|---|---|---|---|
| `src/data/route-geometry/route-1.geometry.json` | R1 | geometry | 12626 | `82a2bbf22bc86e68` |
| `src/data/route-geometry/route-2.geometry.json` | R2 | geometry | 11753 | `b152db6f5181aee0` |
| `src/data/route-geometry/route-3.geometry.json` | R3 | geometry | 21934 | `d8693df9e1bfb03d` |
| `src/data/route-geometry/route-4.geometry.json` | R4 | geometry | 12920 | `c60c5643a771ddbe` |
| `src/data/route-1-road.json` | R1 | road line | 10240 | `60f0fb970a2b477e` |
| `src/data/route-2-road.json` | R2 | road line | 9532 | `724b091c62778661` |
| `src/data/route-3-road.json` | R3 | road line | 18443 | `8167f5ed312a9927` |
| `src/data/route-4-road.json` | R4 | road line | 5147 | `6d837c2b0d7fd337` |
| `src/data/route-1-official.json` | R1 | official line | 13792 | `fb0bbc0161528af2` |
| `src/data/route-2-official.json` | R2 | official line | 3287 | `87a2965b3ce7ef53` |
| `src/data/route-1-osrm.json` | R1 | road line | 2118 | `6fa4866ebefe7a6d` |
| `src/data/route-2-osrm.json` | R2 | road line | 1173 | `beae5a57e6778a17` |
| `src/data/route-1-voice.ts` | R1 | PIN voice | 5617 | `4b6861632e2daf1f` |
| `src/data/pin-chainage.json` | ოთხივე | PIN kilometres | 24606 | `278943b12898b93e` |
| `src/data/audio-audit-pins.fixture.json` | ოთხივე | PIN coordinates/texts | 26877 | `76830d58e29b9d67` |
| `src/data/telavi-routes.ts` | ოთხივე | routes + PINs | 7207 | `a0af3670b9e898f2` |
| `src/data/telavi-landmarks.ts` | ოთხივე | routes + PINs | 3457 | `de1f7f44d0c48730` |
| `src/data/route-polylines.ts` | ოთხივე | route lines | 6027 | `ceeae010bcfc8b73` |
| `src/data/route-geometry.ts` | ოთხივე | geometry loader | 2159 | `68c8e20df4ed4621` |
| `src/data/pin-chainage.ts` | ოთხივე | PIN kilometres | 3930 | `a451bcf45594ef3e` |
| `src/data/route-finish.ts` | ოთხივე | finish | 7590 | `8ac1d00a7fe89b15` |
| `src/data/route-audio.ts` | ოთხივე | PIN audio | 2130 | `0bf94e436abaeba6` |
| `src/data/speed-km-bands.ts` | ოთხივე | speed bands | 3002 | `2cc4e74c7838500e` |
| `src/data/speed-limits.ts` | ოთხივე | speed limits | 9958 | `595a7f13d7050f4a` |
| `src/lib/pure-route-geometry.ts` | ოთხივე | geometry / arrow bearing | 44336 | `ca8d471d4e39b120` |
| `src/lib/arrow-heading.ts` | ოთხივე | arrow | 20460 | `823c89e06defa5d1` |
| `src/lib/round-route-corners.ts` | ოთხივე | route line | 12498 | `a81e6f809c241263` |
| `src/lib/pin-route-line.ts` | ოთხივე | route line | 12684 | `fdfb253009cf247e` |
| `src/lib/pin-chainage-trigger.ts` | ოთხივე | PIN trigger | 9519 | `e627a4652f7bf326` |
| `src/lib/pin-chainage-geometry.ts` | ოთხივე | PIN kilometres | 1776 | `3ce86c3a9828d5c7` |
| `src/lib/pin-audio.ts` | ოთხივე | PIN audio | 13523 | `0a93993d500cf3a7` |
| `src/lib/gps-gap-bridge.ts` | ოთხივე | GPS | 3003 | `f1dbdcf9985f1bc0` |
| `src/lib/route-2-finish-relock.ts` | R2 | finish | 1855 | `567a42343cd5789a` |
| `src/components/ExamDriveSession.tsx` | ოთხივე | GPS / PIN / arrow engine | 211347 | `0ebde105347e73d8` |

მარშრუტების მიხედვით დაყოფილი ჰეშები (ცვლილებისას ზუსტად ჩანს, რომელი მარშრუტი შეიცვალა):
- `src/data/pin-chainage.json`: მარშრუტი 1 `346ef2262aa6`, მარშრუტი 2 `c67cd6c866f5`, მარშრუტი 3 `effefd116cca`, მარშრუტი 4 `9705ffd3b47d`
- `src/data/audio-audit-pins.fixture.json`: მარშრუტი 1 `6043b134366c`, მარშრუტი 2 `db03b735e771`, მარშრუტი 3 `7ec86d1458f9`, მარშრუტი 4 `db3aed1e4422`

### PIN-ების ხმოვანი ფაილები (`public/audio/points/`, ოთხივე მარშრუტი)
| ფაილი | bytes | SHA-256 (პირველი 16) |
|---|---|---|
| `public/audio/დაწყება.wav` | 162332 | `da60770043518a0c` |
| `public/audio/ფინიში.wav` | 141164 | `7f778df244fbb2f1` |
| `public/audio/გილოცავთ.wav` | 239948 | `5b803a00be4bb038` |
| `300 მეტრში გთხოვთ მოუხვიოთ მარჯვნივ.wav` | 275228 | `a08a774aecfd9817` |
| `300 მეტრში წრიული მოძრაობისას გთხოვთ მოუხვიოთ მარჯვნივ.wav` | 402236 | `d1b9c8af7fd254c0` |
| `300 მეტრში, გთხოვთ მოუხვიოთ მარცხნივ.wav` | 310508 | `af4195d107e384a9` |
| `300 მეტრში, წრიული მოძრაობისას გთხოვთ მოუხვიოთ მარცხნივ.wav` | 430460 | `da678d4be6d5454b` |
| `300 მეტრში, წრიული მოძრაობისას, გთხოვთ იმოძრაოთ პირდაპირ.wav` | 388124 | `0ce9734ba1b0a5d1` |
| `500 მეტრში, გთხოვთ მოუხვიოთ მარცხნივ.wav` | 317564 | `7ae9670eab9cf9e0` |
| `500 მეტრში, გთხოვთ მოუხვიოთ მარჯვნივ.wav` | 310508 | `0e3f3cf7f693b99d` |
| `500 მეტრში, წრიული მოძრაობისას გთხოვთ მოუხვიოთ მარჯვნივ.wav` | 423404 | `6fd3284048093615` |
| `500 მეტრში, წრიული მოძრაობისას, გთხოვთ იმოძრაოთ პირდაპირ.wav` | 374012 | `94ddc4477dbf9944` |
| `500 მეტრში, წრიული მოძრაობისას, გთხოვთ მოუხვიოთ მარცხნივ.wav` | 437516 | `a7f424adac0ded1f` |
| `გთხოვთ, იმოძრაოთ მარცხნივ.wav` | 232892 | `537669a5b0180b14` |
| `გთხოვთ, იმოძრაოთ მარჯვნივ.wav` | 225836 | `e3307cb9892d2835` |
| `გთხოვთ, იმოძრაოთ პირდაპირ.wav` | 239948 | `2c1852ff97206fbc` |
| `გთხოვთ, მოუხვიოთ მარცხნივ და შემდეგ მოუხვიოთ მარცხნივ.wav` | 416348 | `34c143183c3a3483` |
| `გთხოვთ, მოუხვიოთ მარცხნივ და შემდეგ მოუხვიოთ მარჯვნივ.wav` | 409292 | `37b35c6b18125d49` |
| `გთხოვთ, მოუხვიოთ მარცხნივ.wav` | 239948 | `e85ab04cb412ec38` |
| `გთხოვთ, მოუხვიოთ მარჯვნივ და შემდეგ მოუხვიოთ მარცხნივ.wav` | 366956 | `84ed8fd768a07839` |
| `გთხოვთ, მოუხვიოთ მარჯვნივ.wav` | 177126 | `d10884cdcdea3a86` |
| `გთხოვთ, შემდეგ მინიშნებამდე იმოძრაოთ პირდაპირ.wav` | 381068 | `fac3507581eb5e89` |
| `მალე, გთხოვთ მოუხვიოთ მარცხნივ და შემდეგ მოუხვიოთ მარცხნივ.wav` | 437516 | `b4e653be80a8b74e` |
| `მალე, გთხოვთ მოუხვიოთ მარცხნივ.wav` | 254060 | `86b577c40daeee78` |
| `მალე, გთხოვთ მოუხვიოთ მარჯვნივ.wav` | 254060 | `686fcd27d87a6a06` |
| `მალე, წრიული მოძრაობისას გთხოვთ მოუხვიოთ მარჯვნივ.wav` | 366956 | `a92715b823bc4a82` |
| `მალე, წრიული მოძრაობისას, გთხოვთ იმოძრაოთ პირდაპირ.wav` | 395180 | `f235f441902ed1b3` |
| `მალე, წრიული მოძრაობისას, გთხოვთ მოუხვიოთ მარცხნივ.wav` | 416348 | `bb67b3ecc17c0551` |
| `მალე, წრიული მოძრაობისას, გთხოვთ მოუხვიოთ მარჯვნივ.wav` | 395180 | `24f20405515f7d9b` |
| `წრიული მოძრაობისას, გთხოვთ იმოძრაოთ მარცხნივ.wav` | 352844 | `6006711765079ff1` |

სრული ჰეშები: `route-protection/routes.lock.json`.

## დაცვის მექანიზმი
1. **Lock + ასლი**: ყოველ დაცულ ფაილს აქვს SHA-256 (ტექსტური ფაილები LF-ით, ასე რომ Windows-ის CRLF ცრუ განგაშს არ იწვევს) და ზუსტი ასლი snapshot-ში.
2. **Commit (git pre-commit hook)**: თუ commit-ში დაცული ფაილის ცვლილებაა — აჩვენებს გაფრთხილებას (მარშრუტი, ფაილი, diff) და კითხულობს:
   `1) კი, დავუშვა ცვლილება` / `2) არა, შევინარჩუნო არსებული დაცული ვერსია`.
   - კი → ახალი ვერსია ხდება დაცული (lock + snapshot ახლდება და commit-ში შედის).
   - არა → დაცული ვერსია აღდგება, უარყოფილის ასლი ინახება `route-protection/.rejected/`-ში, commit ჩერდება.
   - კითხვის დასმა თუ ვერ ხერხდება (GUI / ავტომატური commit) → commit ჩერდება.
   - ჩართვა ახალ კომპიუტერზე: `npm run routes:hooks`.
3. **Build (`prebuild`)**: `npm run build` (Vercel-იც ამას უშვებს) ჩერდება, თუ დაცული ფაილი დადასტურების გარეშე შეიცვალა → ასეთი ვერსია Preview/Production-ზე ვერ აიტვირთება.
4. **ტესტი**: `src/test/route-protection.test.ts` ვარდება ნებისმიერ დაუდასტურებელ ცვლილებაზე.
5. **GitHub CI**: `.github/workflows/route-protection.yml` — ყოველ push/PR-ზე.
6. **AI ასისტენტი**: `CLAUDE.md` — ჯერ გაჩვენოს გაფრთხილება და დაგეკითხოს, სანამ დაცულ ფაილს შეცვლის ან დაამტკიცებს.

ბრძანებები: `npm run routes:check` (`-- --full` სრული diff), `npm run routes:status`,
`npm run routes:approve -- <ფაილი>` (კი), `npm run routes:restore -- <ფაილი>` (არა).

ჩვეულებრივი ცვლილებები (დიზაინი, სხვა გვერდები, Trial, support-chat და ა.შ.) დაცულ ფაილებს არ ეხება და შეუფერხებლად გადის.
შენიშვნა: `ExamDriveSession.tsx` დაცულია მთლიანად (GPS/PIN/ისრის ძრავა იქაა) — ამ ფაილის ნებისმიერი, მათ შორის UI ცვლილებაც, დადასტურებას მოითხოვს.

## დაცვის ტესტები (2026-12-06)
| სცენარი | შედეგი |
|---|---|
| ცვლილების გარეშე: check / build / ტესტი | გადის |
| მარშრუტი 2-ის კოორდინატი შეიცვალა → check | ჩერდება, „მარშრუტი: მარშრუტი 2", diff 41.93099 → 41.93109 |
| restore („არა") | ფაილი ბაიტ-ბაიტ აღდგა |
| მარშრუტი 3-ის PIN 5 +7 მ (pin-chainage.json) | ჩერდება, მხოლოდ „მარშრუტი 3", diff 745.964 → 752.964 |
| npm run build შეცვლილი ფაილით | ჩერდება prebuild-ზე, vite არ ეშვება |
| route-protection ტესტი შეცვლილი ფაილით | ვარდება |
| approve („კი") | ახალი ვერსია დაცულია, check გადის |
| pre-commit, კითხვის გარეშე | commit ჩერდება |
| pre-commit, პასუხი 2 („არა") | ფაილი აღდგა, commit ჩერდება |
| pre-commit, პასუხი 1 („კი") | commit გადის, lock commit-ში შედის |
| git hook run pre-commit (ნამდვილი hook) | მარშრუტი 1-ის ცვლილება ჩერდება; cityroute-main-ში hook არაფერს აკეთებს |
