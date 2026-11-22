# TallyTable

**A role-based restaurant management system with KOT–bill reconciliation for revenue leakage detection.**

Mini-Project · Theme 1: Role-Based Management System · KLE Technological University, Hubballi
Samarth (01FE23BCS012) · Atharva Shetty (01FE23BCS039) · Guide: Neha Panchal

---

## 1. What it does

In most restaurants the kitchen keeps the KOT (Kitchen Order Ticket) and the counter keeps the bill, and nobody compares the two. TallyTable closes that gap:

- Every user has one role (Owner, Manager, Captain, Chef, Cashier, Storekeeper) and can only do that role's work.
- Cancellations follow rules based on kitchen status. Voids and large discounts need a second person's approval.
- A reconciliation job matches every KOT line against the bills, and stock issued against what the recipes of the sold dishes need. It then flags anything that doesn't add up.
- Every sensitive action is written to a tamper-evident, hash-chained audit log.

## 2. Tech stack

| Layer | Technology |
|---|---|
| Frontend | React 18 + Vite |
| Backend | Node.js 18+ and Express (REST API, JWT, RBAC middleware, worker threads) |
| Database | MySQL 8 with the InnoDB engine (transactions, row locks, triggers, views, stored procedures) |
| Data generation | Python 3, standard library only |

## 3. Setup (Windows, macOS or Linux)

You need **Node.js 20 or newer** (22 LTS recommended), **MySQL 8**, and **Python 3**.

```bash
# 1. Backend: install and configure
cd backend
npm install
copy .env.example .env        # Windows   (macOS/Linux: cp .env.example .env)
#    Open .env and set DB_USER / DB_PASSWORD to your MySQL login.

# 2. Create the database (runs database/*.sql in order)
npm run db:setup

# 3. Load the restaurant set-up: menu, recipes, store items (50 kg opening
#    stock each), tables and staff logins. NO orders or bills - you add them.
npm run db:seed

# 4. Start the API on http://localhost:4000
npm start
```

In a second terminal, start the frontend:

```bash
cd frontend
npm install
npm run dev          # opens on http://localhost:5173
```

Alternatively, run `npm run build` in `frontend/` once. The API server then also serves the app at http://localhost:4000.

### Demo logins (password for all: `password123`)

| Role | Username | What to try |
|---|---|---|
| Owner | `owner` | Leakage report → Run reconciliation; Audit log → Verify the chain |
| Manager | `manager` | Today dashboard; Approvals; Store reports; Menu (prices, on/off, recipes); Sales and staff; Leakage report; Stock levels |
| Captain | `captain.sneha` | Tables → start an order or add items; New order; My orders → serve or cancel |
| Chef | `chef.suresh` | Kitchen queue → Start cooking / Mark ready |
| Cashier | `cashier.anita` | Billing counter → create, print and take payment (try a 25% discount) |
| Storekeeper | `store.mahesh` | Record stock received, issued or wasted; answer the Manager's report request |

The database starts empty of orders. Take orders as the Captain, cook them as the Chef, serve them, and bill them at the Cashier's **Billing counter**.

### Billing counter (Cashier)

1. Pick an order under **To bill**. The bill appears as it will print, marked "DRAFT - NOT A BILL".
2. Enter a discount if needed, then **Create bill**. Any discount needs a **reason**, and the Owner and Manager get an alert (bell icon, top right) for every discount and every void request. Discounts above 10% also wait for the Manager's approval.
3. **Print bill**: the receipt shoots up off the screen and the print dialog opens, formatted for an 80 mm thermal printer.
4. Choose Cash, Card or UPI and **Take payment**. The receipt is stamped PAID.
5. Any later print is marked **DUPLICATE COPY** and logged in the audit trail, because reprinting paid bills to collect cash twice is a known fraud.

The restaurant name, address, phone and GSTIN printed on the bill come from `backend/.env`.

### Inventory: automatic deduction by recipe

Every dish has a recipe (grams of each store item per portion). **When a bill is created, the stock of every ingredient goes down by (quantity sold × grams per portion)**, in the same database transaction as the bill, so the two can never disagree.

| Movement | Who records it | Effect on stock |
|---|---|---|
| Received from supplier | Storekeeper | Goes up |
| Sold | Automatic, when a bill is created | Goes down by the recipe |
| Wasted | Storekeeper (spoiled stock), or automatic when a cooked item is cancelled | Goes down |
| Issued to kitchen | Storekeeper | No change: a record of the hand-over, checked against what was cooked |

A voided bill does not put stock back, because the food was already made. The Stock screen shows each item's stock with Low and Out of stock markers.

### Daily store report (Manager ↔ Storekeeper)

1. The Manager opens **Store reports** and presses **Request today's store report**.
2. On the Storekeeper's screen a pop-up appears (on any page, within a few seconds) showing today's numbers. The Storekeeper can add a note and presses **Send today's report**. **Later** hides it for 5 minutes.
3. The Manager's menu shows a badge and a message. The report lists, for every store item, **opening, received, sold (by recipe), wasted and closing** stock for the day. A kitchen check compares what the store issued with what the dishes cooked that day should have used, and highlights items with unexplained use.

The report is frozen when it is sent, so later stock entries cannot change it. Both the request and the send are written to the audit log, and the database blocks the requester from also being the sender.

The Manager also has **Sales and staff** (daily revenue, cancellations by captain, orders served but not yet billed), **Leakage report** and **Stock levels**.

### More features

- **Today dashboard (Owner, Manager):** revenue, bills paid, average bill, running orders, items in the kitchen, pending approvals, discounts and voids, sales by hour, payment methods, top 5 dishes, low stock, and today's cash closings. Refreshes by itself.
- **Tables (Captain):** the floor at a glance — free, occupied (amount, time, items cooking or ready) and waiting to pay. Tap a free table to start an order; tap an occupied one to **add items**, which sends an extra KOT for the same order.
- **Menu (Manager, Owner):** add dishes, change prices, switch items off when they run out, and edit each dish's recipe. Price, availability, name and recipe changes are all written to the audit log by database triggers.
- **Low-stock alerts:** each store item has a reorder level (default 5 kg, editable by the Storekeeper). When a bill or wastage takes it below that level, the Storekeeper and Manager get one alert. It re-arms when stock is received again.
- **Close my shift (Cashier):** shows the cash, card and UPI taken since the last closing. The cashier counts the drawer; any difference needs a note, is recorded and audited, and alerts the Owner and Manager.

### Use it on your phone (KOTs from the table)

Phones connect to the Mac over the **same Wi-Fi** — nothing to install on the phone.

1. Start TallyTable on the Mac as usual (`npm start` in `backend`, `npm run dev` in `frontend`). The frontend terminal now also prints a **Network** address such as `http://192.168.1.20:5173`.
2. On the Mac, click **Open on a phone** (on the login page, or the phone icon next to your name). Scan the QR code with the phone's camera — or type the address into the phone's browser.
3. The first time, macOS may ask whether **node** may accept incoming connections: click **Allow**.
4. Make it an app: iPhone (Safari) Share → **Add to Home Screen**; Android (Chrome) ⋮ → **Add to Home screen**. It opens full-screen with its own icon.

On a phone the menu moves to a **bottom tab bar** (with **More** for everything else). Captains get the **Tables** floor view and **New order**, where a **Send KOT** bar stays at the bottom while you scroll the menu, with a search box for dishes. Chefs can use a phone or kitchen tablet: tap **Turn on sound** once and each new KOT beeps (and vibrates on Android).

Over Wi-Fi the phone uses `http://`, and browsers only allow the **fingerprint sensor and the camera** on secure `https://` pages or on the computer itself. So on the phone, log in with the password; set up fingerprints, record faces and run cameras on the main computer. (Serving the app over https would lift this — a later step.) If the Mac's address changes (new Wi-Fi), open **Open on a phone** again for the new QR code.

### Fingerprint login

Any staff member can log in with their fingerprint instead of the password:

1. Log in with the password once, click the **fingerprint icon** next to your name (bottom left), and press **Add this device's fingerprint**. Touch the sensor when asked.
2. Next time, on the login page, type your username (or leave it empty) and press **Log in with fingerprint**.

It works with **Touch ID** on a Mac, **Windows Hello**, and phone fingerprint sensors, using the WebAuthn standard (passkeys). The fingerprint never leaves the device: the device keeps a private key that only the fingerprint unlocks, and TallyTable stores just the matching public key. At login the server sends a random one-time challenge, the device signs it, and the server checks the signature. Every fingerprint login and every added or removed fingerprint is written to the audit log, and the Owner can **Reset** a person's fingerprints from Staff and roles (lost phone, left the job). The password always keeps working.

Browsers only allow fingerprint login on `https://` sites or on `localhost`. On your own laptop, `http://localhost:5173` works as it is. To use it from a phone on the same Wi-Fi you need HTTPS (for example a tunnel such as ngrok), then set `RP_ID` to that host name and add its address to `ORIGINS` in `backend/.env`.

### Staff attendance and the camera supervisor

**Clock in / out (every role).** The button at the top of the screen clocks you in or out. If you have fingerprint login set up, it asks for your fingerprint, so nobody can clock in for someone else. Without a fingerprint the entry is marked *unverified* in the report. Hours per person per day appear under **Staff and floor → Staff hours** (Owner, Manager).

**Camera supervisor (Owner, Manager).** Open **Camera supervisor** on a spare phone or laptop, give the camera a name, pick what it watches, and press **Start camera**:

- **Staff area:** counts people and records a *phone-use* event whenever a phone is held for 5 seconds or more.
- **Kitchen pass:** counts plates and pizzas waiting on the pass; when they are picked up it records *food out*. **Staff and floor → Camera** compares food out with items marked served, hour by hour, and flags hours where clearly more food left the kitchen than the system served.

The AI (TensorFlow.js COCO-SSD) runs inside the browser on that device. **No video is recorded or uploaded** — only small events (time, type, count, duration). The model downloads once from Google's servers, so the camera device needs internet the first time. Keep the page open and the device plugged in; it keeps the screen awake while watching.

**Tables served** (orders per table, revenue, average stay, tables per captain) comes from the orders and bills, not from the camera.

**Be honest about accuracy:** a general-purpose model sees phones clearly at close range but can miss them far away or in poor light, and it counts food *items*, not which dish or which table. Treat camera numbers as leads to check, not proof. It also cannot tell *who* is on screen — that would need face recognition, which is sensitive biometric data; attendance uses fingerprints instead.

**Before using cameras on real staff:** under India's Digital Personal Data Protection Act 2023, tell staff where cameras are, what they check and why, get their consent, and keep the data only as long as needed. Put up a visible notice.

### Face recognition

**Record my face (every role).** Click the **face icon** next to your name (bottom left). Read how the data is handled, tick the consent box, and press **Record my face**. Follow the on-screen prompts (look straight, turn left, turn right…) while it takes 5 samples. You can record again or **delete your face data** from the same screen at any time; the Owner can delete anyone's from **Staff and roles**.

**On the camera.** With **Recognise staff faces** ticked, the Camera supervisor puts a name box on everyone who recorded their face, logs one *presence* event per person per minute, and attaches phone-use events to the person holding the phone. People who have not recorded a face show as *Unknown* (useful for spotting strangers in staff areas).

How it works: the browser turns each face into a **descriptor** — 128 numbers that are close together for the same person and far apart for different people. Recognition finds the nearest recorded descriptor; if the distance is under 0.5 it is that person, otherwise *Unknown*. **No photo is ever stored**, only these numbers, and only with the person's consent (the consent time is saved and audited). The models are included with the app, so recognition works without internet.

### End-of-day report

**Day report (Owner, Manager)** shows one day on one page, for any date:
- things to check today (unbilled food, late cancellations, voids after payment, cash mismatches, camera vs served, unknown people, heavy phone use);
- money (revenue, bills, average bill, GST, payment methods) and orders by type with top dishes;
- **every staff member**: hours clocked, time seen on camera, phone use, and work done (orders, cancellations, bills, discounts);
- every discount (with reason), void and cancellation; cash closings; stock received / used / wasted; camera food check.

Press **Print / save as PDF** for a clean printed copy. Every evening at `DAY_REPORT_TIME` (default 22:30, set in `backend/.env`) the Owner and Manager get an alert that the day's report is ready.

### Connecting your existing CCTV

Most restaurant CCTV (Hikvision, CP Plus, Dahua…) records to a DVR/NVR and gives every camera an **RTSP** address. Browsers cannot play RTSP, so a small free program, **go2rtc**, runs on the restaurant PC and turns each camera into a stream the Camera supervisor page can use. Nothing is recorded or uploaded — go2rtc only passes the live picture through, on your local network.

```
CCTV camera / NVR  --RTSP-->  go2rtc (restaurant PC)  --HTTP-->  TallyTable Camera supervisor page (AI runs here)
```

1. **Download go2rtc** from github.com/AlexxIT/go2rtc/releases (`go2rtc_mac_arm64.zip` for Apple-silicon Macs, `go2rtc_mac_amd64.zip` for Intel Macs, `go2rtc_win64.zip` for Windows). For H.265 cameras also install **ffmpeg** (`brew install ffmpeg` on a Mac).
2. **Find each camera's RTSP address.** Usual formats (check your model's manual):
   - Hikvision: `rtsp://USER:PASSWORD@IP:554/Streaming/Channels/102` — `101` = camera 1 full quality, `102` = camera 1 sub-stream, `202` = camera 2 sub-stream.
   - CP Plus / Dahua: `rtsp://USER:PASSWORD@IP:554/cam/realmonitor?channel=1&subtype=1` — `subtype=0` full quality, `1` sub-stream.
   - Use the **sub-stream**: 640×480 is plenty for the AI and uses far less computer power.
   - If the password has special characters, encode them (`@` → `%40`, `#` → `%23`).
   - Not sure? Open `http://localhost:1984` after starting go2rtc and use **Add** to search the network for cameras.
3. **Edit `cctv/go2rtc.yaml`** (in this project) with your addresses and run `./go2rtc -config go2rtc.yaml` from that folder. Test by opening `http://localhost:1984` and clicking a stream.
4. **In TallyTable** → Camera supervisor → *Video source: Existing CCTV camera*, and paste:
   - `http://<PC-address>:1984/api/stream.mp4?src=kitchen_pass` for H.264 cameras (best), or
   - `http://<PC-address>:1984/api/stream.mjpeg?src=kitchen_pass_mjpeg` if the picture does not play — usually an **H.265** camera. (Better still: set the camera's sub-stream to H.264 in the NVR settings.)
5. **For 24/7:** open one browser window per camera on the restaurant PC, tick **Start automatically when this page opens**, keep the windows visible (not minimised), and turn off sleep. If the picture freezes — a network blip or an NVR reboot — the page reconnects by itself.

`<PC-address>` is `localhost` when go2rtc runs on the same computer as the browser; otherwise that computer's IP address (System Settings → Wi-Fi → Details on a Mac). Keep go2rtc on the local network — never forward port 1984 to the internet, because the config file contains your camera passwords.

### After Review 3: login sessions, table sessions, chef slider, store-driven availability

Run `npm run db:setup` again (it now also runs `database/05_sessions_and_availability.sql`), or, to keep an existing database, run only that file once: `mysql -u root -p tallytable < database/05_sessions_and_availability.sql`. The limits below are set in `backend/.env` (see `.env.example`).

**Login and authorisation (E1).**
1. *Authentication* — username + password (bcrypt hash) or fingerprint (WebAuthn). **5 wrong passwords lock the account for 15 minutes** (logged).
2. A *login session* row is created (`user_sessions`) and its id travels inside the JWT. A login lasts one **10-hour shift**.
3. *Authorisation* — on **every** request the server checks the token, that the session is still live (not logged out, not past the shift, account still active), then the role's permission (RBAC). No permission → 403, written to the audit log.
4. **Auto log-out after 15 minutes with no taps or keys** (screens refreshing themselves do not count). The Chef role is exempt so the kitchen display stays on (`IDLE_EXEMPT_ROLES`). Log out ends the session on the server too.

**Table sessions with a time limit (E2).** A table session runs from seating the guests (first KOT) to payment. The limit is **180 minutes**; the Captain and Manager get an alert **30 minutes before**, and again when it is over. An over-limit table takes **no new KOTs** until the Manager presses **Extend +30 min** (Today → Table sessions, logged) or the bill is paid. A table can have only one running session. The Tables screen shows minutes used / left on every card.

**Order limits (E2).** At most **10** of one dish per line, **25** dishes per KOT and **100** portions per table session.

**Chef's ON/OFF slider (E2/E3).** Chef → **Today's menu**: one slider per dish — right = ON (serving today), left = OFF. Every change is logged with the chef's name. (The Manager's Menu on/off still removes a dish from the menu completely.)

**Availability from store stock (E1/E3).** For every dish the app works out **plates possible = min over its recipe of ⌊free stock ÷ grams per plate⌋**, where free stock = store stock − what open orders will still use. A dish is available only when it is on the menu, the chef slider is ON and at least one plate can be made. The Captain's menu re-reads this every 8 seconds: unavailable dishes turn grey with the reason, and dishes with 5 or fewer plates show "Only N left". When the Storekeeper records new stock the dishes come back by themselves. If two captains order the last plate at the same moment, the ingredient rows are locked (`SELECT … FOR UPDATE`, in id order) inside the KOT transaction, so only one KOT goes through and the other is told the dish is not available.

### Demo history (optional)

To show the fraud detection at the review, load 14 days of generated history with planted fraud:

```bash
npm run db:setup
npm run db:seed:demo
```

It contains two planted fraudsters: `captain.ravi`, who makes late cancellations, and `cashier.kiran`, who voids bills after payment. Run `npm run db:setup` and `npm run db:seed` again to go back to a clean restaurant.

## 4. Demos for the review

Run these from `backend/`:

| Command | What it shows | Course |
|---|---|---|
| `npm run demo:race` | The same order changed at once by the Captain and the Chef, first **without** and then **with** the row lock | OS |
| `npm run demo:tamper` | Secretly edits one audit entry in MySQL; the verifier points to that exact entry | DBMS, DM |
| `npm run evaluate` | Needs `db:seed:demo`. Runs reconciliation over the history and scores it against the planted fraud (precision / recall) | DSA, DM |
| `npm test` | 14 unit tests: heap and aging, set difference, z-score, stock variance, state machine, separation of duties, hash chain | All |

Results on the demo history:

| Check | Planted | Caught | Wrong flags |
|---|---|---|---|
| Unbilled KOT lines | 25 | 25 | 0 |
| Late cancellations | 15 | 15 | 3 |
| Voids after payment | 8 | 8 | 0 |
| Unusual cancel / void rate | 2 staff | 2 | 0 |
| Stock over-issue | 8 | 8 | 0 |

The 3 wrong flags are genuine complaint cancellations that the generator adds on purpose, which is why the Owner still reviews every flag. The data is synthetic and clean, so real restaurant data would score lower.

## 5. Where each engine lives

| Engine | Files | Main ideas |
|---|---|---|
| **E1 Access Control** | `backend/src/engines/e1-access/` (`auth.js`, `rbac.js`), `database/04_views_and_roles.sql` | JWT login, bcrypt passwords, RBAC as a relation Roles × Permissions, separation of duties, Boolean discount rule |
| **E2 Order Lifecycle** | `backend/src/engines/e2-orders/` (`stateMachine.js`, `orderService.js`, `billingService.js`) | Finite state machine, cancellation rules by kitchen status, `SELECT … FOR UPDATE` row locking, ACID billing |
| **E3 Kitchen Scheduling** | `backend/src/engines/e3-kitchen/` (`priorityQueue.js`, `kitchenService.js`) | Binary max-heap, priority with aging (no starvation), O(log n) push/pop |
| **E4 Reconciliation** | `backend/src/engines/e4-reconcile/` (`reconcile.js`, `worker.js`, `reconService.js`) | Hash-set difference O(n + m), leave-one-out z-score, recipe-based stock variance, worker thread |
| **E5 Audit & Reporting** | `backend/src/engines/e5-audit/`, `database/02_procedures.sql`, `database/03_triggers.sql` | SHA-256 hash chain, triggers that cannot be bypassed, reporting views |

## 6. Course mapping in the code

| Course | Where to point in the code |
|---|---|
| **OS** | `orderService.js`: critical section with `FOR UPDATE`. `scripts/raceDemo.js`: race condition. `priorityQueue.js`: priority scheduling and aging. `reconService.js` / `worker.js`: worker threads. `config/db.js`: connection pool |
| **DBMS** | `01_schema.sql`: 3NF, keys, `CHECK` constraints (including separation of duties). `02_procedures.sql`: stored procedures. `03_triggers.sql`: triggers. `04_views_and_roles.sql`: views, with `v_unbilled_kot_lines` as set difference in SQL. `withTransaction()`: ACID |
| **SE** | Engine-per-folder structure, requirement IDs from the S1 document, unit tests, the `evaluate` script |
| **DSA** | Max-heap, hash `Set` / `Map` lookups, sorting, complexity notes in comments |
| **WT** | React screens in `frontend/src/screens/`, REST routes in `routes/api.js`, JWT, RBAC middleware |
| **DM** | Relations and functions (RBAC), Boolean rules, set difference, finite state machine, hash chain |

## 7. Data

- `data/generate.py` builds 14 days of history (840 orders), then plants fraud cases and saves the answers to `data/generated/ground_truth.json`.
- Put the Maven Analytics **Pizza Place Sales** CSVs (`pizza_types.csv`, `pizzas.csv`, `orders.csv`, `order_details.csv`) in `data/raw/` and the generator will use the real menu, ingredients and order baskets instead of its built-in menu. Prices are multiplied by 20 to look like rupees.
- The cancellation and discount rates are parameters at the top of `generate.py`. Set them from the Food Delivery Order History dataset if you download it.

## 8. Known limits

- If food is cooked **without any KOT**, KOT matching cannot see it. Stock variance catches part of this.
- Separation of duties cannot stop **two people cheating together**. The audit log and the rate checks make it visible.
- Someone with database access can delete the audit log, but the hash chain makes any deletion or edit **detectable**.
- Single outlet only. No payment gateway, aggregator integration or printers (as scoped in S0).
