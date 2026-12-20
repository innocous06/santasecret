# Secret Santa, Sorted - AWS Deployment Guide

Minimal AWS CLI setup (adjust `AWS_REGION` as needed; `ap-south-1` shown below). Commands use bash syntax; on Windows, run in Git Bash/CloudShell or translate line continuations (`\` -> `` ` ``) and `$VAR` syntax for PowerShell.

## 0. Set variables

```bash
export AWS_REGION=ap-south-1
export ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
export TABLE_NAME=SecretSanta
export POOL_NAME=secret-santa-users
export FN_NAME=secret-santa-api
export ROLE_NAME=secret-santa-lambda-role
```

## 1. DynamoDB single table (`SecretSanta`)

```bash
aws dynamodb create-table \
  --region "$AWS_REGION" \
  --table-name "$TABLE_NAME" \
  --attribute-definitions \
    AttributeName=PK,AttributeType=S \
    AttributeName=SK,AttributeType=S \
  --key-schema \
    AttributeName=PK,KeyType=HASH \
    AttributeName=SK,KeyType=RANGE \
  --billing-mode PAY_PER_REQUEST
```

Wait until active:

```bash
aws dynamodb wait table-exists --region "$AWS_REGION" --table-name "$TABLE_NAME"
```

## 2. Amazon Cognito User Pool + App Client

```bash
export USER_POOL_ID=$(aws cognito-idp create-user-pool \
  --region "$AWS_REGION" \
  --pool-name "$POOL_NAME" \
  --auto-verified-attributes email \
  --username-attributes email \
  --query 'UserPool.Id' --output text)

export CLIENT_ID=$(aws cognito-idp create-user-pool-client \
  --region "$AWS_REGION" \
  --user-pool-id "$USER_POOL_ID" \
  --client-name secret-santa-web \
  --no-generate-secret \
  --explicit-auth-flows ALLOW_USER_PASSWORD_AUTH ALLOW_REFRESH_TOKEN_AUTH \
  --query 'UserPoolClient.ClientId' --output text)

echo "USER_POOL_ID=$USER_POOL_ID"
echo "CLIENT_ID=$CLIENT_ID"
```

## 3. IAM role for Lambda

```bash
cat > /tmp/trust.json <<'EOF'
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": { "Service": "lambda.amazonaws.com" },
      "Action": "sts:AssumeRole"
    }
  ]
}
EOF

aws iam create-role \
  --role-name "$ROLE_NAME" \
  --assume-role-policy-document file:///tmp/trust.json

aws iam attach-role-policy \
  --role-name "$ROLE_NAME" \
  --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole

cat > /tmp/ddb-policy.json <<EOF
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": [
        "dynamodb:GetItem",
        "dynamodb:PutItem",
        "dynamodb:UpdateItem",
        "dynamodb:DeleteItem",
        "dynamodb:Query",
        "dynamodb:TransactWriteItems"
      ],
      "Resource": "arn:aws:dynamodb:${AWS_REGION}:${ACCOUNT_ID}:table/${TABLE_NAME}"
    }
  ]
}
EOF

aws iam put-role-policy \
  --role-name "$ROLE_NAME" \
  --policy-name SecretSantaDynamoAccess \
  --policy-document file:///tmp/ddb-policy.json
```

## 4. Package and deploy Lambda (Node.js 20 ESM) + Function URL

```bash
cd backend
npm install --omit=dev
zip -r ../backend.zip index.mjs matcher.mjs store.mjs package.json node_modules
cd ..

sleep 8 # wait for IAM role propagation

aws lambda create-function \
  --region "$AWS_REGION" \
  --function-name "$FN_NAME" \
  --runtime nodejs20.x \
  --handler index.handler \
  --role "arn:aws:iam::${ACCOUNT_ID}:role/${ROLE_NAME}" \
  --zip-file fileb://backend.zip \
  --timeout 15 \
  --memory-size 256 \
  --environment "Variables={TABLE_NAME=${TABLE_NAME},COGNITO_USER_POOL_ID=${USER_POOL_ID},COGNITO_CLIENT_ID=${CLIENT_ID},DEMO_MODE=true,ALLOWED_ORIGINS=*}"

# Note: CORS and OPTIONS preflight are handled inside backend/index.mjs
# (do not add --cors here, or browsers will reject duplicate Allow-Origin headers).
export FN_URL=$(aws lambda create-function-url-config \
  --region "$AWS_REGION" \
  --function-name "$FN_NAME" \
  --auth-type NONE \
  --query 'FunctionUrl' --output text)

aws lambda add-permission \
  --region "$AWS_REGION" \
  --function-name "$FN_NAME" \
  --statement-id FunctionURLAllowPublicAccess \
  --action lambda:InvokeFunctionUrl \
  --principal "*" \
  --function-url-auth-type NONE

echo "LAMBDA_FUNCTION_URL=$FN_URL"
```

Disable demo persona switching after judging by updating `DEMO_MODE=false` and tightening `ALLOWED_ORIGINS` to your Amplify domain:

```bash
aws lambda update-function-configuration \
  --region "$AWS_REGION" \
  --function-name "$FN_NAME" \
  --environment "Variables={TABLE_NAME=${TABLE_NAME},COGNITO_USER_POOL_ID=${USER_POOL_ID},COGNITO_CLIENT_ID=${CLIENT_ID},DEMO_MODE=false,ALLOWED_ORIGINS=https://main.<app-id>.amplifyapp.com}"
```

## 5. AWS Amplify Hosting environment variables

Connect this GitHub repository in AWS Amplify Console, set the **App root directory** to `frontend` (build command: `npm run build`, output directory: `dist`), and add these environment variables:

```env
VITE_API_URL=https://<your-lambda-url>.lambda-url.ap-south-1.on.aws
VITE_COGNITO_REGION=ap-south-1
VITE_COGNITO_CLIENT_ID=<your-cognito-app-client-id>
VITE_DEMO_MODE=true
```

Set `VITE_DEMO_MODE=false` in production so the Judge Demo Switcher bar is hidden.

## 6. Quick smoke test

```bash
curl -s "${FN_URL}health"
curl -s -X POST "${FN_URL}demo/seed"
```

## 7. Note on `aws-jwt-verify` / Cognito

- `backend/index.mjs` validates Cognito ID tokens (`tokenUse: "id"`).
- `x-demo-user` is accepted ONLY when `DEMO_MODE=true` and ONLY for the 6 seeded persona IDs (`demo-aarav`, `demo-diya`, `demo-kabir`, `demo-meera`, `demo-rohan`, `demo-ananya`).
