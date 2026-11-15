# Request to the SATashkent platform team: sign-in with SATashkent accounts for SUper

Draft, November 2026. To send to the platform team; SUper builds the integration once they answer.

---

**Subject:** SUper: sign-in with SATashkent accounts (OpenID Connect)

Hello,

SUper is the Student Union's app for clubs and events at SATashkent. Students currently make a separate account with an email and password. We'd like them to sign in with their SATashkent account instead, so that they don't need another password and SUper always shows their correct name, branch and grade.

**What we're asking for**

1. **An OpenID Connect client for SUper**, with a client ID and a client secret. The secret would be kept server-side (Google Cloud Secret Manager) and never sent to the app.
2. **Redirect URIs:**
   - `https://super-test--super-satashkent.us-central1.hosted.app/auth/satashkent/callback` (test)
   - the production address, once it's set up
3. **The authorization code flow with PKCE.** Scopes: `openid profile`, plus any scope that covers the fields below.
4. **These fields about the signed-in student**, in the ID token or from the userinfo endpoint:

   | Field | Why SUper needs it |
   |---|---|
   | Stable user ID (`sub`) | Links the SATashkent account to the SUper account |
   | Full name | Shown on the profile and on event tickets |
   | Photo | The profile picture, optional |
   | Branch or group (e.g. Drujba, Chilanzar) | "My branch" events and clubs |
   | Grade (9, 10, 11, gap year, alumni) or role (staff, mentor) | Event audiences and club standing |
   | Phone number | Optional; only for organizers to reach registered attendees if an event changes |
   | Active status (enrolled / left / alumni) | Accounts of students who have left can be paused |
   | Email | Optional; for account recovery and notices |

5. **The discovery document URL** (`/.well-known/openid-configuration`) and a **test account or two** on a staging instance, if you have one.

**What SUper does with the data**

- It is used only inside SUper. It is never sold or shared, and it is not used for advertising.
- Name, photo, branch and grade are shown on the student's SUper profile. Phone and email are never shown publicly.
- SUper refreshes these fields each time the student signs in. A student who leaves SATashkent can be paused automatically, based on their active status.
- Students who already have a SUper account link it once on first sign-in, so nothing they've done in SUper is lost.

**Contact:** the SUper team, through the Student Union.

Thank you!
