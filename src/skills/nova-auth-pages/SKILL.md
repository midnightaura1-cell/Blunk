---
name: nova-auth-pages
description: Use when the user wants sign in, sign up / register, forgot password or account pages in what they're building.
---
# Sign-in and registration pages

- Pages: Sign in, Create account, Forgot password, (optional) verify email, account settings.
- Fields: email + password (show/hide toggle), name on sign-up, password strength meter, terms checkbox if needed.
- Validation: inline, friendly messages; disable submit while sending; never clear the form on error.
- Accessibility: labels, autocomplete attributes (email, current-password, new-password), Enter submits.
- Social buttons (Google/Apple/GitHub) as visual options when asked.
- Without a backend: clearly mark it as a front-end demo; never store real passwords in plain localStorage — store only a demo session flag. With a backend, use a real auth provider and HTTPS.
