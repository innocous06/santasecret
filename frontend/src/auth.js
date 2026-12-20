const REGION = import.meta.env.VITE_COGNITO_REGION || "";
const CLIENT_ID = import.meta.env.VITE_COGNITO_CLIENT_ID || "";
const STORAGE_KEY = "sss_cognito_session";

export function isCognitoConfigured() {
  return Boolean(REGION && CLIENT_ID);
}

function endpoint() {
  return `https://cognito-idp.${REGION}.amazonaws.com/`;
}

async function cognitoCall(target, body) {
  if (!isCognitoConfigured()) {
    throw new Error("Cognito is not configured (set VITE_COGNITO_REGION and VITE_COGNITO_CLIENT_ID).");
  }
  const res = await fetch(endpoint(), {
    method: "POST",
    headers: {
      "content-type": "application/x-amz-json-1.1",
      "x-amz-target": `AWSCognitoIdentityProviderService.${target}`,
    },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || data.__type || "Cognito request failed.");
  }
  return data;
}

export async function signUp({ email, password, name }) {
  return cognitoCall("SignUp", {
    ClientId: CLIENT_ID,
    Username: email,
    Password: password,
    UserAttributes: [
      { Name: "email", Value: email },
      { Name: "name", Value: name },
    ],
  });
}

export async function confirmSignUp({ email, code }) {
  return cognitoCall("ConfirmSignUp", {
    ClientId: CLIENT_ID,
    Username: email,
    ConfirmationCode: code,
  });
}

export async function signIn({ email, password }) {
  const data = await cognitoCall("InitiateAuth", {
    AuthFlow: "USER_PASSWORD_AUTH",
    ClientId: CLIENT_ID,
    AuthParameters: {
      USERNAME: email,
      PASSWORD: password,
    },
  });
  const result = data.AuthenticationResult;
  if (!result?.IdToken) {
    throw new Error("Sign-in did not return an ID token.");
  }
  const session = {
    idToken: result.IdToken,
    email,
    expiresAt: Date.now() + (result.ExpiresIn || 3600) * 1000,
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  return session;
}

export function loadSession() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const session = JSON.parse(raw);
    if (!session.idToken || Date.now() > session.expiresAt) {
      localStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return session;
  } catch {
    return null;
  }
}

export function signOut() {
  localStorage.removeItem(STORAGE_KEY);
}
