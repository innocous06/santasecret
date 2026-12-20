# Secret Santa, Sorted

Full-stack gift exchange app built on AWS Amplify Hosting, Amazon Cognito, AWS Lambda (Node.js 20 ESM Function URL), and a single Amazon DynamoDB table (`SecretSanta`, PK/SK).

## What it does

- **Multi-city exchanges:** Create or join groups with a budget cap, ship-by date, invite code, city, shipping note, and wishlist items validated against the budget.
- **Valid draws without leaks:** Randomized Kuhn's augmenting-path bipartite matching forbids self-matches and honors directed or bidirectional exclusions. Assignments are committed atomically via DynamoDB `TransactWriteItems` and never returned in the draw response.
- **Blind privacy:** Each participant reads only their own assignment (`GET /groups/:id/my-match`) and can lock it once purchased (`POST /groups/:id/gift-bought`).
- **3-tier late dropout recovery:** When someone drops out after the draw, the backend repairs the exchange without revealing assignments:
  1. `direct-splice`: `A -> B` if allowed.
  2. `protected-2-swap`: Swap with an unbought giver `C -> X` to form `A -> X` and `C -> B`.
  3. `partial-rematch`: Re-match only unbought givers and unmatched receivers while locking purchased gifts.
- **Demo mode (optional):** When `DEMO_MODE=true` and `VITE_DEMO_MODE=true`, judges can seed a 6-city group (Delhi, Mumbai, Bengaluru, Pune, Chennai, Kolkata) with 2 exclusion pairs and switch between the 6 personas from the top bar.

## AWS stack

- **AWS Amplify Hosting:** Serves the Vite + React + Tailwind frontend (`frontend/`).
- **Amazon Cognito:** User Pool sign-up, email verification, and `USER_PASSWORD_AUTH` ID tokens verified in Lambda with `aws-jwt-verify`.
- **AWS Lambda (Node.js 20 ESM, Function URL):** Single-file router (`backend/index.mjs`) with pure matching logic (`backend/matcher.mjs`) and DynamoDB adapter (`backend/store.mjs`).
- **Amazon DynamoDB:** Single table `SecretSanta` with composite key `(PK, SK)` storing group metadata, members, exclusions, assignments (keyed by giver), and privacy-safe audit logs.

## Structure

```
backend/
  index.mjs          Lambda Function URL router and auth
  matcher.mjs        Randomized Kuhn matching + 3-tier dropout recovery
  store.mjs          DynamoDB DocumentClient wrapper
  matcher.test.mjs   Node built-in unit tests for matcher invariants
  package.json
frontend/
  src/App.jsx        UI (Wishlist, My Secret Match, Organizer Controls)
  src/api.js         Lambda Function URL client
  src/auth.js        Lightweight Cognito fetch auth helper
  src/index.css      Tailwind base + minimal ambient snow layer
  package.json
DEPLOY.md            AWS CLI deployment steps
```

## Verify locally

```bash
# Backend matcher tests (no AWS account needed)
cd backend
node --test matcher.test.mjs

# Frontend build check
cd ../frontend
npm install
npm run build
```

See [DEPLOY.md](./DEPLOY.md) for AWS CLI deployment commands.

## AI tools disclosure

AI coding assistance was used to scaffold and review the repository code, tests, and deployment docs.

## License

[MIT](./LICENSE)
