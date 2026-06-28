# FinPulse Frontend

This branch is for the AWS Amplify frontend deployment only.

## Local Development

1. Install dependencies:
   `npm install`
2. Copy `.env.example` to `.env.local`.
3. Set the public backend API URL:
   `VITE_API_BASE_URL=https://api.yourdomain.com`
4. Run the frontend:
   `npm run dev`

## AWS Amplify

- Branch: `amplify-frontend-only`
- Build command: `npm run build`
- Output directory: `dist`
- Required environment variable: `VITE_API_BASE_URL`

Do not place backend secrets in this branch. Keep `DATABASE_URL`, JWT secrets,
AI provider keys, and AWS credentials in the separately deployed backend.
