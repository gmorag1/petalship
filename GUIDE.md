# Your first app, step by step

This guide takes you from nothing to a live app on your own web address. You don't need to know
how to code, and you never type in a terminal. Plan on about 20 minutes the first time.

## What you need

- **A GitHub account** (free). Your apps' code is kept there, and the builder runs on GitHub's free
  cloud computers, called codespaces.
- **A Claude Pro or Max plan.** Claude does the building, using your own plan. The builder never
  uses a paid API key.
- **Later, only if you want them:**
  - **Supabase** (free) for a real database and sign-in. Its free plan allows 2 active projects.
  - **Stripe** (free to set up) for payments. The builder only uses test mode, so no real money moves.
  - **Vercel** (free Hobby plan, for personal, non-commercial sites) to put your app online.
  - **A web address** you've bought, like myshop.com, if you want one.

## 1. Open the builder

1. Go to the builder's page on GitHub and press **Open in GitHub Codespaces**, then **Create codespace**.
2. Wait a minute or two the first time (sometimes up to 5; after that, about a minute). Then click
   **Click here to open Petalship** on the "Petalship is starting" screen.

You can also take [a quick tour on the Petalship website](https://gmorag1.github.io/petalship/).

## 2. Get set up

A **Get set up** card shows what's left, with one button for each step. Each step turns green when
it's done.

1. **Claude:** press the button and sign in to your Claude account.
2. **GitHub:** press the button and sign in, so the builder can make your app's code folder.

## 3. Start an app

1. Under **Projects**, press **Start a new app**.
2. Pick **Your own idea**, or a starter: a booking site, a store or a tracker.
3. Give it a name and answer three quick questions: who will use it, the three main things they'll
   do, and whether people sign in and how it should look.
4. Claude writes a one-page plan. Read it, change anything you like, then press **Yes, build it**.

The preview on the right shows your app as it's built. Until you add a database, anything you type
into the app is kept in your own browser, so you can try it straight away.

## 4. Make it yours

Type what you want in plain words, like "make the header dark green" or "add a page with my
opening hours", and press Send. Some easier ways:

- **Try next:** after each change, tap one of the three ideas under Claude's reply.
- **✎ Edit:** press it, click any words in the preview and type over them, or pick a new colour.
  Press Enter and Claude makes the change.
- **⌖ Select:** click something in the preview, then say what to change about it.
- **🎤 Talk:** say what you want instead of typing (not in Firefox).
- **📎 Attach:** drop your logo, a photo, a screenshot of something you like, a PDF, or a
  spreadsheet saved as CSV onto the chat. Ask Claude to use it in the app.
- **Phone, Tablet, Desktop:** see how the app looks on each.

If a change isn't right:

- **⇆ Before and after** under Claude's reply lets you drag across to compare, then keep it or undo it.
- **Undo** goes back one change, and **History** shows a picture of every version to go back to.
- If the page hits an error, a note under the preview says what went wrong in plain words.
  Press **Fix it**.

## 5. Add sign-in or payments (optional)

Press **＋ Add** and pick **Database**, **Sign-in** or **Payments**. The builder asks for what it needs once:

- **Database:** connect your free Supabase account once, and the builder makes your app its own
  database and sets up its tables.
- **Sign-in:** needs a database, so add that first.
- **Payments:** your Stripe **test** keys. At stripe.com, turn on Test mode, then open Developers, then API keys. Live keys are refused.

These stay on the builder's computer, in a file only you can read. They never go into your code or onto GitHub.

## 6. Get feedback (optional)

Press **Share** to get a link friends can open to try your app and leave comments. Comments show up
in the builder; press **Fix this** to send one to Claude. Turn sharing off and the link stops working.

## 7. Put it online

1. Press **Go live**. The first time, the builder asks you to connect Vercel: sign up at vercel.com (signing up
   with GitHub is easiest), open Account Settings, then Tokens, make a token, and paste it in. It's kept only on the builder's computer.
2. The builder sends your app to your Vercel account and gives you its address, ending in `.vercel.app`.
3. After each later change, press **Go live** again to update the site.

## 8. Use your own web address (optional)

Press **Web address**, type the address you bought (like myshop.com), and press **Connect**. The builder
shows one or two settings to add where you bought the address. Add them there, come back, and press
**Check again**. It can take from a few minutes to a few hours to start working.

## Good to know

- **Costs:** the builder is free. GitHub gives about 60 hours a month of codespace time for free, and
  it switches itself off after 30 minutes of no use. Claude's work comes out of your Claude plan;
  the **Plan** note at the top shows when you're getting close to its limit and when it resets.
- **Coming back:** go to github.com/codespaces and click your codespace. Everything is kept.
- **It's all yours:** the code is in your GitHub, the data in your Supabase, the site on your Vercel.
  If you stop using the builder, your app keeps running.
- **Tell us what you think:** the speech-bubble button at the top opens a short feedback note on
  GitHub. You read it over and press Submit there. Notes are public, so leave out personal details.
- **Safety:** before anything goes to GitHub or online, the builder checks for secret keys and
  database tables anyone could read, and stops if it finds one. See [SECURITY.md](SECURITY.md).
