"""
TallyTable data generator
=========================
Builds a realistic restaurant history (menu, recipes, staff, orders, KOTs,
bills, payments, cancellations, stock) and then INJECTS known fraud cases.
The list of injected cases is saved to generated/ground_truth.json so the
reconciliation engine's detection rate can be measured (backend/scripts/evaluate.js).

Menu source
-----------
* If the Maven Analytics "Pizza Place Sales" CSVs are placed in data/raw/
  (pizza_types.csv, pizzas.csv, orders.csv, order_details.csv), the menu,
  ingredients and order baskets are taken from them.
* Otherwise a built-in menu with the same structure is used, so the project
  runs out of the box.

Cancellation / discount rates are parameters below. Calibrate them from the
Food Delivery Order History dataset (share of 'Canceled' orders, typical
discount %) when you have it downloaded.

Only the Python standard library is needed (random with a fixed seed, so
every run produces the same data).

Usage:  python3 generate.py [--days 14] [--orders-per-day 60] [--seed 42]
"""
import argparse, csv, json, random
from datetime import datetime, timedelta, date
from pathlib import Path

HERE = Path(__file__).parent
RAW, OUT = HERE / "raw", HERE / "generated"

# ---------------- tunable parameters (calibrate from real data) ----------
NORMAL_CANCEL_RATE   = 0.03    # share of lines cancelled early (placed/preparing)
DISCOUNT_RATE        = 0.15    # share of bills given a small discount
SMALL_DISCOUNT_PCTS  = [5, 10]
NORMAL_VOID_RATE     = 0.005   # voids BEFORE payment (legitimate corrections)
STOCK_NOISE_SD       = 0.02    # normal day-to-day issue error (2%)
PRICE_MULTIPLIER     = 20      # Maven prices are in USD; x20 gives rupee-like prices
TAX_RATE             = 0.05    # 5% GST on restaurant food

# ---------------- fraud to inject (the ground truth) ----------------------
N_UNBILLED_LINES       = 25    # served but never billed
N_FRAUD_LATE_CANCELS   = 15    # cancelled after being served, by one captain
N_LEGIT_LATE_CANCELS   = 3     # genuine late cancellations (e.g. complaint) -> false positives
N_FRAUD_VOIDS          = 8     # paid bills voided afterwards, by one cashier
N_STOCK_FRAUD_DAYS     = 4     # days on which 2 ingredients are over-issued
STOCK_FRAUD_EXTRA      = 0.15  # +15% over-issue

STAFF = [  # (full name, username, role)
    ("Prakash Hegde",  "owner",          "Owner"),
    ("Meera Kulkarni", "manager",        "Manager"),
    ("Ravi Patil",     "captain.ravi",   "Captain"),   # fraud: late cancels
    ("Sneha Joshi",    "captain.sneha",  "Captain"),
    ("Arjun Naik",     "captain.arjun",  "Captain"),
    ("Kavya Rao",      "captain.kavya",  "Captain"),
    ("Suresh Gowda",   "chef.suresh",    "Chef"),
    ("Imran Shaikh",   "chef.imran",     "Chef"),
    ("Kiran Desai",    "cashier.kiran",  "Cashier"),   # fraud: voids after payment
    ("Anita Menon",    "cashier.anita",  "Cashier"),
    ("Mahesh Kamath",  "store.mahesh",   "Storekeeper"),
]

# Built-in fallback menu, same shape as Maven's pizza_types.csv
FALLBACK_TYPES = [
    ("bbq_ckn",   "The Barbecue Chicken Pizza", "Chicken", "Barbecued Chicken, Red Peppers, Green Peppers, Tomatoes, Red Onions, Barbecue Sauce"),
    ("thai_ckn",  "The Thai Chicken Pizza",     "Chicken", "Chicken, Pineapple, Tomatoes, Red Peppers, Thai Sweet Chilli Sauce"),
    ("cali_ckn",  "The California Chicken Pizza","Chicken","Chicken, Artichoke, Spinach, Garlic, Jalapeno Peppers, Fontina Cheese, Gouda Cheese"),
    ("classic_dlx","The Classic Deluxe Pizza",  "Classic", "Pepperoni, Mushrooms, Red Onions, Red Peppers, Bacon"),
    ("hawaiian",  "The Hawaiian Pizza",         "Classic", "Sliced Ham, Pineapple, Mozzarella Cheese"),
    ("pepperoni", "The Pepperoni Pizza",        "Classic", "Mozzarella Cheese, Pepperoni"),
    ("margherita","The Margherita Pizza",       "Classic", "Tomatoes, Basil, Garlic"),
    ("four_cheese","The Four Cheese Pizza",     "Veggie",  "Ricotta Cheese, Gorgonzola Piccante Cheese, Mozzarella Cheese, Parmigiano Reggiano Cheese, Garlic"),
    ("veggie_veg","The Vegetables + Vegetables Pizza","Veggie","Mushrooms, Tomatoes, Red Peppers, Green Peppers, Red Onions, Zucchini, Spinach, Garlic"),
    ("mexicana",  "The Mexicana Pizza",         "Veggie",  "Tomatoes, Red Peppers, Jalapeno Peppers, Red Onions, Cilantro, Corn, Chipotle Sauce, Garlic"),
    ("spicy_ital","The Spicy Italian Pizza",    "Supreme", "Capocollo, Tomatoes, Goat Cheese, Artichokes, Peperoncini verdi, Garlic"),
    ("big_meat",  "The Big Meat Pizza",         "Supreme", "Bacon, Pepperoni, Italian Sausage, Chorizo Sausage"),
]
FALLBACK_PRICES = {"S": 12.0, "M": 16.0, "L": 20.5}
SIZE_FACTOR = {"S": 0.75, "M": 1.0, "L": 1.3, "XL": 1.6, "XXL": 1.9}
BASE_INGREDIENTS = [("Pizza Dough", 180), ("Mozzarella Cheese", 90), ("Tomato Sauce", 60)]
TOPPING_GRAMS = 35


def load_menu():
    """Return (types, pizzas, baskets). baskets = list of lists of (pizza_id, qty)."""
    pt, pz, od = RAW / "pizza_types.csv", RAW / "pizzas.csv", RAW / "order_details.csv"
    if pt.exists() and pz.exists():
        print("Using Maven Pizza Place CSVs from data/raw/")
        with open(pt, encoding="latin-1") as f:
            types = [(r["pizza_type_id"], r["name"], r["category"], r["ingredients"]) for r in csv.DictReader(f)]
        with open(pz, encoding="latin-1") as f:
            pizzas = [(r["pizza_id"], r["pizza_type_id"], r["size"], float(r["price"])) for r in csv.DictReader(f)]
        baskets = []
        if od.exists():
            by_order = {}
            with open(od, encoding="latin-1") as f:
                for r in csv.DictReader(f):
                    by_order.setdefault(r["order_id"], []).append((r["pizza_id"], int(r["quantity"])))
            baskets = list(by_order.values())
        return types, pizzas, baskets
    print("Maven CSVs not found in data/raw/ - using the built-in menu")
    pizzas = [(f"{t[0]}_{s.lower()}", t[0], s, p) for t in FALLBACK_TYPES for s, p in FALLBACK_PRICES.items()]
    return FALLBACK_TYPES, pizzas, []


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--days", type=int, default=14)
    ap.add_argument("--orders-per-day", type=int, default=60)
    ap.add_argument("--seed", type=int, default=42)
    a = ap.parse_args()
    rnd = random.Random(a.seed)
    OUT.mkdir(exist_ok=True)

    types, pizzas, baskets = load_menu()

    # ---------------- menu, ingredients, recipes ------------------------
    categories = sorted({t[2] for t in types})
    cat_id = {c: i + 1 for i, c in enumerate(categories)}
    ingr_names = {n for n, _ in BASE_INGREDIENTS}
    for t in types:
        ingr_names.update(x.strip() for x in t[3].split(","))
    ingredients = [{"id": i + 1, "name": n, "unit": "g"} for i, n in enumerate(sorted(ingr_names))]
    ingr_id = {x["name"]: x["id"] for x in ingredients}
    type_by_id = {t[0]: t for t in types}

    menu_items, recipes, pid_to_mid = [], [], {}
    for i, (pid, tid, size, price) in enumerate(pizzas):
        t = type_by_id[tid]
        mid = i + 1
        pid_to_mid[pid] = mid
        menu_items.append({"id": mid, "code": pid, "name": t[1], "category_id": cat_id[t[2]],
                           "size": size, "price": round(price * PRICE_MULTIPLIER, 2)})
        f = SIZE_FACTOR.get(size, 1.0)
        rec = {ingr_id[n]: g * f for n, g in BASE_INGREDIENTS}
        for top in (x.strip() for x in t[3].split(",")):
            rec[ingr_id[top]] = rec.get(ingr_id[top], 0) + TOPPING_GRAMS * f
        recipes += [{"menu_item_id": mid, "ingredient_id": k, "qty_per_unit": round(v, 2)} for k, v in rec.items()]
    recipe_of = {}
    for r in recipes:
        recipe_of.setdefault(r["menu_item_id"], []).append((r["ingredient_id"], r["qty_per_unit"]))
    price_of = {m["id"]: m["price"] for m in menu_items}

    staff = [{"id": i + 1, "full_name": n, "username": u, "role": r} for i, (n, u, r) in enumerate(STAFF)]
    uid = {s["username"]: s["id"] for s in staff}
    captains = [s["id"] for s in staff if s["role"] == "Captain"]
    cashiers = [s["id"] for s in staff if s["role"] == "Cashier"]
    manager, store = uid["manager"], uid["store.mahesh"]
    tables = [{"id": i + 1, "label": f"T{i + 1}"} for i in range(12)]

    # ---------------- order history -------------------------------------
    orders, kots, items, cancels = [], [], [], []
    start_day = date.today() - timedelta(days=a.days)
    oid = kid = iid = cid = 0
    for d in range(a.days):
        day = start_day + timedelta(days=d)
        for _ in range(a.orders_per_day):
            ts = datetime(day.year, day.month, day.day, rnd.randint(11, 22), rnd.randint(0, 59), rnd.randint(0, 59))
            otype = rnd.choices(["dine_in", "takeaway", "delivery"], [0.6, 0.2, 0.2])[0]
            oid += 1; kid += 1
            orders.append({"id": oid, "order_type": otype, "table_id": rnd.choice(tables)["id"] if otype == "dine_in" else None,
                           "captain_id": rnd.choice(captains), "created_at": ts.isoformat(sep=" ")})
            kots.append({"id": kid, "order_id": oid, "created_by": orders[-1]["captain_id"], "created_at": ts.isoformat(sep=" ")})
            if baskets:
                basket = [(pid_to_mid[p], q) for p, q in rnd.choice(baskets) if p in pid_to_mid]
            else:
                basket = [(rnd.choice(menu_items)["id"], rnd.choice([1, 1, 1, 2])) for _ in range(rnd.randint(1, 4))]
            for mid, q in basket:
                iid += 1
                it = {"id": iid, "order_id": oid, "kot_id": kid, "menu_item_id": mid, "qty": q,
                      "unit_price": price_of[mid], "status": "served", "cooked": 1, "created_at": ts.isoformat(sep=" ")}
                if rnd.random() < NORMAL_CANCEL_RATE:          # normal early cancellation
                    st = rnd.choice(["placed", "preparing"])
                    it["status"], it["cooked"] = "cancelled", 0
                    cid += 1
                    cancels.append({"id": cid, "order_item_id": iid, "requested_by": orders[-1]["captain_id"],
                                    "reason": rnd.choice(["Customer changed mind", "Ordered by mistake", "Long wait"]),
                                    "status_at_request": st,
                                    "decision": "auto_approved" if st == "placed" else "approved",
                                    "decided_by": None if st == "placed" else manager, "flagged": 0,
                                    "created_at": (ts + timedelta(minutes=5)).isoformat(sep=" ")})
                items.append(it)

    truth = {"unbilled_items": [], "late_cancel_ids": [], "void_bill_ids": [], "stock": [],
             "high_cancel_users": [uid["captain.ravi"]], "high_void_users": [uid["cashier.kiran"]]}

    # ---- inject: late cancellations after serving (fraud by Ravi) -------
    served = [it for it in items if it["status"] == "served"]
    ravi_items = [it for it in served if orders[it["order_id"] - 1]["captain_id"] == uid["captain.ravi"]]
    for it in rnd.sample(ravi_items, N_FRAUD_LATE_CANCELS):
        it["status"] = "cancelled"
        cid += 1
        ts = datetime.fromisoformat(it["created_at"]) + timedelta(minutes=40)
        cancels.append({"id": cid, "order_item_id": it["id"], "requested_by": uid["captain.ravi"],
                        "reason": "Customer did not like it", "status_at_request": "served",
                        "decision": "approved", "decided_by": manager, "flagged": 1, "created_at": ts.isoformat(sep=" ")})
        truth["late_cancel_ids"].append(cid)
    # genuine late cancellations by other captains (will show up as false positives)
    others = [it for it in served if it["status"] == "served" and orders[it["order_id"] - 1]["captain_id"] != uid["captain.ravi"]]
    for it in rnd.sample(others, N_LEGIT_LATE_CANCELS):
        it["status"] = "cancelled"
        cid += 1
        ts = datetime.fromisoformat(it["created_at"]) + timedelta(minutes=30)
        cancels.append({"id": cid, "order_item_id": it["id"], "requested_by": orders[it["order_id"] - 1]["captain_id"],
                        "reason": "Hair found in food - complaint", "status_at_request": "served",
                        "decision": "approved", "decided_by": manager, "flagged": 1, "created_at": ts.isoformat(sep=" ")})

    # ---- inject: unbilled KOT lines ------------------------------------
    still_served = [it for it in items if it["status"] == "served"]
    unbilled = set(x["id"] for x in rnd.sample(still_served, N_UNBILLED_LINES))
    truth["unbilled_items"] = sorted(unbilled)

    # ---------------- bills, payments, approvals ------------------------
    bills, bill_items, payments, approvals = [], [], [], []
    bid = biid = pmid = apid = 0
    lines_by_order = {}
    for it in items:
        lines_by_order.setdefault(it["order_id"], []).append(it)
    for o in orders:
        lines = [it for it in lines_by_order.get(o["id"], []) if it["status"] == "served" and it["id"] not in unbilled]
        if not lines:
            o["status"] = "open"
            continue
        bid += 1
        cashier = rnd.choice(cashiers)
        created = datetime.fromisoformat(o["created_at"]) + timedelta(minutes=rnd.randint(40, 90))
        subtotal = round(sum(it["qty"] * it["unit_price"] for it in lines), 2)
        discount = round(subtotal * rnd.choice(SMALL_DISCOUNT_PCTS) / 100, 2) if rnd.random() < DISCOUNT_RATE else 0
        tax = round((subtotal - discount) * TAX_RATE, 2)
        b = {"id": bid, "order_id": o["id"], "cashier_id": cashier, "subtotal": subtotal, "discount": discount,
             "tax": tax, "total": round(subtotal - discount + tax, 2), "status": "paid", "voided_after_payment": 0,
             "created_at": created.isoformat(sep=" "), "paid_at": (created + timedelta(minutes=3)).isoformat(sep=" "),
             "voided_at": None}
        if rnd.random() < NORMAL_VOID_RATE:           # legitimate void before payment
            b.update(status="voided", paid_at=None, voided_at=(created + timedelta(minutes=2)).isoformat(sep=" "))
            apid += 1
            approvals.append({"id": apid, "bill_id": bid, "kind": "void", "amount": b["total"], "reason": "Wrong table billed",
                              "requested_by": cashier, "decision": "approved", "decided_by": manager,
                              "created_at": created.isoformat(sep=" ")})
        else:
            pmid += 1
            payments.append({"id": pmid, "bill_id": bid, "amount": b["total"], "method": rnd.choice(["cash", "card", "upi", "upi"]),
                             "received_by": cashier, "created_at": b["paid_at"]})
        o["status"] = "paid"
        bills.append(b)
        for it in lines:
            biid += 1
            bill_items.append({"id": biid, "bill_id": bid, "order_item_id": it["id"], "qty": it["qty"], "unit_price": it["unit_price"]})

    # ---- inject: voids AFTER payment by Kiran -----------------------------
    kiran_paid = [b for b in bills if b["cashier_id"] == uid["cashier.kiran"] and b["status"] == "paid"]
    for b in rnd.sample(kiran_paid, N_FRAUD_VOIDS):
        b.update(status="voided", voided_after_payment=1,
                 voided_at=(datetime.fromisoformat(b["paid_at"]) + timedelta(minutes=20)).isoformat(sep=" "))
        apid += 1
        approvals.append({"id": apid, "bill_id": b["id"], "kind": "void", "amount": b["total"], "reason": "Duplicate bill",
                          "requested_by": uid["cashier.kiran"], "decision": "approved", "decided_by": manager,
                          "created_at": b["voided_at"]})
        truth["void_bill_ids"].append(b["id"])

    # ---------------- stock movements ------------------------------------
    moves, mvid = [], 0
    expected = {}   # (day, ingredient) -> grams of cooked food
    for it in items:
        if it["cooked"]:
            day = it["created_at"][:10]
            for ing, q in recipe_of[it["menu_item_id"]]:
                expected[(day, ing)] = expected.get((day, ing), 0) + q * it["qty"]
    days = sorted({k[0] for k in expected})
    fraud_ings = [ingr_id["Mozzarella Cheese"], ingr_id.get("Pepperoni", ingredients[0]["id"])]
    fraud_days = set(rnd.sample(days, N_STOCK_FRAUD_DAYS))
    for ing in ingredients:          # opening stock
        mvid += 1
        moves.append({"id": mvid, "ingredient_id": ing["id"], "kind": "receive", "qty": 200000,
                      "recorded_by": store, "created_at": f"{days[0]} 09:00:00"})
    for (day, ing), q in sorted(expected.items()):
        extra = STOCK_FRAUD_EXTRA if (day in fraud_days and ing in fraud_ings) else 0
        issued = q * (1 + rnd.gauss(0, STOCK_NOISE_SD) + extra)
        mvid += 1
        moves.append({"id": mvid, "ingredient_id": ing, "kind": "issue", "qty": round(max(issued, 1), 2),
                      "recorded_by": store, "created_at": f"{day} 10:00:00"})
        if extra:
            truth["stock"].append({"day": day, "ingredient_id": ing})

    data = {"categories": [{"id": v, "name": k} for k, v in cat_id.items()], "menu_items": menu_items,
            "ingredients": ingredients, "recipes": recipes, "tables": tables, "staff": staff,
            "orders": orders, "kots": kots, "order_items": items, "cancellations": cancels,
            "bills": bills, "bill_items": bill_items, "payments": payments, "approvals": approvals,
            "stock_movements": moves}
    (OUT / "seed.json").write_text(json.dumps(data))
    (OUT / "ground_truth.json").write_text(json.dumps(truth, indent=2))
    print(f"orders={len(orders)} lines={len(items)} bills={len(bills)} cancellations={len(cancels)} "
          f"stock_moves={len(moves)}")
    print(f"injected: {len(truth['unbilled_items'])} unbilled lines, {len(truth['late_cancel_ids'])} late cancels, "
          f"{len(truth['void_bill_ids'])} voids after payment, {len(truth['stock'])} stock over-issues")


if __name__ == "__main__":
    main()
