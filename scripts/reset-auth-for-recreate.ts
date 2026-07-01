import "dotenv/config";
import { getPortfolioItem, getUserByEmail, markUserForAccountRecreate, revokeUserTokens } from "../src/db/repositories";

const targetEmail = process.argv[2]?.trim().toLowerCase();

async function main() {
  if (!targetEmail) {
    throw new Error("Email is required. Usage: npm run auth:reset-recreate -- user@example.com");
  }

  const user = await getUserByEmail(targetEmail);
  if (!user) {
    console.log(`No existing auth row found for ${targetEmail}. The email is already free to register.`);
    return;
  }

  const portfolio = await getPortfolioItem(user.userId);
  const updated = await markUserForAccountRecreate(user.userId);
  await revokeUserTokens(user.userId);

  console.log(`Auth reset enabled for ${updated.email}.`);
  console.log(`Preserved userId: ${updated.userId}`);
  console.log(`Preserved cashBalance: ${portfolio?.cashBalance ?? "portfolio not found"}`);
  console.log("Old sessions were revoked. Register again with the same email to set a new password.");
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
