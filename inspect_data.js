const mongoose = require("mongoose");

const MONGO_URI = process.env.MONGO_URI;
if (!MONGO_URI) {
  console.error("ERROR: MONGO_URI environment variable is required.");
  process.exit(1);
}

async function run() {
  await mongoose.connect(MONGO_URI);

  const Product = mongoose.models.Product || mongoose.model("Product", new mongoose.Schema({}, { strict: false }));

  console.log("=== FULL PRODUCT DOC: PS4 FAT 500GB UNSEALED ===");
  const p1 = await Product.findById("6a9c07918aa26ed7e41dfb1a").lean();
  console.log(JSON.stringify(p1, null, 2));

  console.log("\n=== FULL PRODUCT DOC: PS4 SLIM 500GB UNSEALED ===");
  const p2 = await Product.findById("6a9c07928aa26ed7e41dfb1c").lean();
  console.log(JSON.stringify(p2, null, 2));

  await mongoose.disconnect();
}

run().catch(console.error);
