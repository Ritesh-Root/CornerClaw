import type { DB } from "../plugins/cornerclaw/src/db.js";
import type { Kind } from "../plugins/cornerclaw/src/ranking.js";
import { keywords, minor } from "../plugins/cornerclaw/src/sanitize.js";
type Item = [
  kind: Kind,
  title: string,
  price: number,
  stockOrHours: number | null,
  tags: string,
];
type Shop = [
  id: string,
  name: string,
  category: string,
  lat: number,
  lng: number,
  hours: string,
  items: Item[],
];
export const center = { lat: 12.935, lng: 77.624 };
const shops: Shop[] = [
  [
    "phonehub",
    "PhoneHub Electronics",
    "phones",
    12.944,
    77.626,
    "09:00-21:00",
    [
      ["product", "Redmi 13C 4/128", 8999, 2, "5g phone android"],
      ["product", "Samsung A15", 12499, 1, "5g phone android"],
      ["product", "Realme Narzo", 10999, 3, "5g phone android"],
      ["product", "20W USB-C charger", 499, 7, "fast adapter"],
      ["product", "USB-C cable", 149, 9, "charging"],
      ["product", "Wired earphones", 249, 6, "audio"],
      ["product", "Cotton socks", 119, 3, "pair"],
      [
        "service",
        "iPhone 12 screen replacement",
        4800,
        5,
        "repair fix cracked display",
      ],
    ],
  ],
  [
    "fixit",
    "FixIt Mobile Care",
    "repair",
    12.94,
    77.626,
    "09:00-21:00",
    [
      [
        "service",
        "iPhone 12 screen replacement",
        4500,
        3,
        "repair fix cracked display",
      ],
      [
        "service",
        "Redmi screen replacement",
        1800,
        2,
        "repair fix cracked display",
      ],
      ["service", "Battery swap", 1200, 1, "phone battery repair"],
      ["service", "Charging port repair", 600, 2, "usb"],
      ["service", "Camera lens repair", 900, 3, "glass"],
      ["product", "Silicone case", 159, 8, "phone cover"],
      ["product", "USB-C cable", 120, 5, "charging"],
      ["buyback", "Broken Redmi Note 10", 1500, null, "sell phone"],
    ],
  ],
  [
    "resale",
    "Second Life Phones",
    "resale",
    12.932,
    77.616,
    "10:00-21:00",
    [
      ["product", "Used iPhone 11", 18000, 1, "phone apple"],
      ["product", "Refurbished Redmi Note 12", 7500, 1, "5g phone android"],
      ["buyback", "Broken Redmi Note 10", 2100, null, "sell phone"],
      ["buyback", "Broken iPhone 11", 2500, null, "sell phone"],
      ["buyback", "Broken Realme Narzo", 800, null, "sell phone"],
      [
        "service",
        "iPhone 12 screen replacement",
        3900,
        4,
        "repair fix cracked display",
      ],
      ["product", "Used Bluetooth headset", 699, 2, "audio"],
      ["product", "Used Pixel 6a", 10500, 1, "5g phone android"],
    ],
  ],
  [
    "threads",
    "Daily Threads Garments",
    "garments",
    12.932,
    77.626,
    "09:00-21:00",
    [
      ["product", "Cotton socks", 99, 30, "pair"],
      ["product", "Cotton vest", 199, 12, "undershirt"],
      ["product", "Handkerchief", 49, 15, "cotton"],
      ["product", "Canvas belt", 299, 4, "belt"],
      ["product", "Folding umbrella", 359, 8, "rain"],
      ["product", "Cotton scarf", 239, 5, "clothing"],
      ["product", "Crew neck T-shirt", 349, 10, "cotton tee"],
      ["product", "Linen shirt", 899, 4, "shirt"],
    ],
  ],
  [
    "tailor",
    "Stitch Right Tailors",
    "tailor",
    12.927,
    77.631,
    "10:00-20:00",
    [
      ["service", "Hem pants", 150, 24, "alteration trousers"],
      ["service", "Blouse stitching", 600, 48, "stitch fabric cloth"],
      ["service", "Shirt stitching", 700, 48, "stitch fabric cloth"],
      ["service", "Basic alterations", 100, 4, "repair clothes"],
      ["service", "Zip replacement", 120, 3, "zipper"],
      ["service", "Button repair", 50, 1, "shirt"],
      ["service", "Shorten sleeves", 180, 8, "alteration"],
      ["service", "Skirt stitching", 450, 24, "stitch cloth"],
    ],
  ],
];

export function seed(db: DB, currency = "INR", now = new Date().toISOString()) {
  const shop =
    db.prepare(`INSERT INTO vendors(id,agent_id,name,category,lat,lng,address,open_hours,verified,created_at)
 VALUES (?,?,?,?,?,?,?,?,1,?) ON CONFLICT(id) DO NOTHING`);
  const listing =
    db.prepare(`INSERT INTO listings(id,vendor_id,kind,title,normalized,tags,price_minor,currency,qty,turnaround_hours,condition,last_confirmed_at,created_at,updated_at)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`);
  db.transaction(() => {
    if (db.prepare("SELECT 1 FROM listings WHERE currency<>?").get(currency))
      throw new Error("Use a separate database for a different currency.");
    for (const [id, name, category, lat, lng, hours, items] of shops) {
      shop.run(
        id,
        "vendor-" + id,
        name,
        category,
        lat,
        lng,
        "Demo Lane, Koramangala",
        hours,
        now,
      );
      items.forEach(([kind, title, price, amount, tags], i) => {
        const condition =
          kind !== "product"
            ? null
            : title.startsWith("Used")
              ? "used"
              : title.startsWith("Refurbished")
                ? "refurb"
                : "new";
        listing.run(
          id + "-" + (i + 1),
          id,
          kind,
          title,
          keywords(title + " " + tags),
          tags,
          minor(price),
          currency,
          kind === "product" ? amount : null,
          kind === "service" ? amount : null,
          condition,
          now,
          now,
          now,
        );
      });
    }
  }).immediate();
}
