# Petalship

![Petalship in 30 seconds: describe an app, Claude plans it, watch it come to life, see every change, go live in one click](docs/petalship-promo.gif)

Build web apps by describing them in plain English, and own everything you make. Free and open source.

There is no company in the middle. Every piece lives in accounts you own:
the code in your GitHub, the data in your own Supabase database, and the live site on your own Vercel
account and domain. If you stop using the builder, your app keeps running and the code is still yours.

Claude Code makes each change, the live preview updates in front of you, and **Go live** puts it on
your site. It runs in your browser with nothing to install and uses your own Claude Pro or Max plan,
so there's no builder subscription to pay for.

**New here?** Visit [the Petalship website](https://gmorag1.github.io/petalship/) for a quick tour,
or follow [the step-by-step guide](GUIDE.md) from nothing to a live app.

```
 you describe a change ──► Claude Code edits the code ──► the preview updates
                                                               │
          your live site updates ◄── Go live ◄── you like what you see
```

## Why not just use Claude Code?

You can, if you're comfortable installing developer tools and using the Terminal. Petalship runs the
same Claude Code on your own plan. What it adds is everything around it that a non-coder would
otherwise have to set up by hand:

| | Claude Code alone | With Petalship |
|---|---|---|
| **Getting started** | Install Claude Code plus the tools your app needs (like Node.js and Git), usually with some Terminal commands | Runs in your browser: one button, two sign-ins, nothing to install, no Terminal |
| **Saving your code** | Make a GitHub repo and connect it yourself | Each app gets its own private repo in your GitHub, saved as you go, with undo to any version |
| **A database** | Make a Supabase project, copy its keys, set up tables and security rules | One click makes your own free Supabase database, sets up its tables with security rules turned on |
| **Going live** | Connect Vercel, add your settings and deploy | Connect Vercel once, then press **Go live** |
| **Safety** | Up to you to spot a secret key or an open table before you publish | Checks every publish and stops on secret keys and tables anyone could read |
| **Making changes** | Describe changes in words | Also tap any part of the preview, edit text in place, and compare before and after |
| **Feedback** | Send a screenshot or a deployed link | A share link where friends try the app and comment on the part they mean |

## Use it in your browser (nothing to install)

[![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/gmorag1/petalship?quickstart=1)

1. Press the button above and then **Create codespace**. GitHub makes a free cloud computer for you
   and sets everything up. The first start usually takes a minute or two (sometimes up to 5); after that, about a minute.
2. On the "Petalship is starting" screen, wait about a minute, then click
   **Click here to open Petalship**. It opens the builder in a new tab.
3. Two sign-ins, both from the builder's own screen: **Claude** (your Claude plan does the work)
   and **GitHub** (where your apps are kept). You type nothing in a terminal.
4. Under **Projects**, pick **Start a new app** (from your own idea, or a booking site, store or
   tracker starter), or paste the GitHub link of an app you already have.

**What it costs:** nothing from us. GitHub gives every personal account about 60 hours a month of this
computer for free, and it switches itself off after 30 minutes of no use so the hours last. You can set
that to up to 4 hours at github.com/settings/codespaces. Claude's work comes out of your own Claude plan.

**Who can see it:** only you. The builder's addresses in a codespace are private to your GitHub account,
and the builder also locks itself to the first browser that opens it, so no one else gets in even if
the address is ever made public. To use it from another browser of yours, open the link that starts
"Open the builder in another browser" in the codespace's Terminal (on the "Petalship is starting"
screen, press Control and the backtick key ` together to show it).

**Safety check:** before **Publish** or **Go live** sends anything to GitHub, the builder checks the
changes for secret keys, .env files and Supabase tables anyone could read, and stops if it finds one.
It also tries the app's real database as a brand-new user who owns nothing: if that user can read or
change other people's rows, Claude fixes the rules and the check runs again before anything is sent.
See [SECURITY.md](SECURITY.md) for everything it does to keep you safe.

**Coming back:** open github.com/codespaces and click your codespace. Your apps, chats and sign-ins are kept.

**Videos:** Claude films your app with Chrome, which setup installs for you. If that install ever
fails, everything else still works.

## Compared with other open-source builders

Other open-source builders do the same basic job, so here is what this one does that they don't,
compared with Claudable (checked November 2026):

- **No Terminal:** one button and two sign-ins in the builder's own screen to start.
  Claudable's setup is six Terminal steps and three access keys made by hand.
- **Start from an idea:** answer three quick questions, read a one-page plan, then press Build. Or
  start from a booking site, store or tracker and change anything you like.
- **Plan before building:** a Plan mode that writes the steps out for you to edit first.
- **Point and change:** click anything in the preview, then say what to change about it.
- **Undo and full history:** every change is saved and you can go back to any of them.
- **Bring your own app:** open an app you already have on GitHub, not only new ones.
- **A safety check before publishing:** stops on secret keys and database tables anyone could read.
- **Each person sees only their own data:** apps with sign-in keep each user's data to themselves by default, and before going live Petalship tries to reach other people's rows as a new user, then has Claude fix any leak.
- **Safe changes to real data:** before a change would delete, rename or reshape data your app
  already holds, it says what would change ("deletes the phone field from all 50 bookings") and
  waits for Go ahead. Then it saves a copy of those tables first, and **Restore data** puts them back.
- **Videos:** ask for a walkthrough and Claude makes an MP4 of your app.

## How it works, in one minute

- **Start a new app:** under **Projects**, pick your own idea or a starter (booking site, store,
  tracker), give it a name and answer three quick questions. The builder makes a private repo on
  your GitHub with a Next.js starter in it, opens the preview, and Claude writes a one-page plan.
  Edit the plan if you like, then press **Yes, build it**. Until the app has a database, its data
  is kept in your browser so the preview works straight away.
- **＋ Add:** one click adds a database, sign-in (email and password, or an emailed link) or payments
  (Stripe Checkout in test mode, so no real money moves). For a database, connect your Supabase
  account once and the builder makes your app its own free database and sets up its tables. Later
  changes to the database run by themselves when they only add things. One that would delete, rename
  or reshape data the app already holds waits for your OK, and a copy of those tables is saved first
  (in the same database, in a `petalship_backup` schema the app can't reach). Sign-in
  needs a database; payments need your Stripe test keys. Keys stay in a file
  on this computer that only you can read, never in your code or on GitHub, and Claude Code is not
  allowed to open it. Admin keys and live Stripe keys are refused.
- **Share for feedback:** press **Share** to get a link friends can open to try the app and leave
  comments (they can point at the part they mean). Comments show up in the builder, and **Fix this**
  puts one in the message box for you to send to Claude. Friends reach only the app, never the
  builder. Turn sharing off and the link stops at once; turning it on again makes a new link. In a
  codespace the builder makes the link's port public for you, or shows the two clicks if GitHub
  won't let it, and makes it private again when you turn sharing off.
- **Get set up:** a short checklist on first open shows each step (Claude, GitHub, your app, a
  database, hosting, going live) with one button each, and ticks them off as you go. Hide it any
  time; the **Setup** button brings it back.
- **Try next:** after each change, three ideas for what to do next. Tap one to send it.
- **✎ Edit:** press it, then click any words in the preview and type over them, or pick a new text
  or background colour from the little bar that appears. Press Enter (or Done) and Claude makes the
  change in the code. Escape throws it away.
- **🎤 Talk:** press it and say what you want instead of typing; your words fill the message box,
  and you press Send. It uses your browser's own speech-to-text, which most browsers run on their maker's
  servers. Chrome, Edge and Safari have it; Firefox doesn't, so the button doesn't show there.
- **📎 Attach:** drop pictures, a logo, a PDF, or a spreadsheet saved as CSV anywhere on the chat
  (or paste them). Claude reads them, and if you want one in the app, like your logo or a price
  list, it copies it in. Up to 4 files, 5 MB each. Excel and Word files need saving as CSV or PDF
  first; the builder tells you how.
- **⇆ Before and after:** after each change, press **Before and after** under Claude's reply and
  drag across the picture to compare the app with how it looked one change earlier, then **Keep it**
  or **Undo this change**. **History** shows a small picture of every version, so you can spot the
  one to go back to. The pictures are of the home page, taken by Chrome on the builder's computer
  (the same Chrome videos use), so anything your app saves only in your own browser won't be in
  them. Without Chrome there are no pictures, and everything else works the same.
- **Plan meter** (top bar): how close you are to your Claude plan's limit and when it resets, as
  Claude Code reports it while it works. Claude Code always says whether you're fine, getting close
  or at the limit; it gives an exact percentage only in some versions, so the bar shows only when it
  does. Your Claude account's settings always show the exact amount.
- **Problems in plain English:** if the page hits an error while you click around, a note under
  the preview says what went wrong in plain words, with **Fix it** to have Claude fix it.
- **Self-fixing:** if a change breaks the preview (the app won't start, or its page shows an
  error), Claude gets the error and fixes it, up to two tries, before showing you. If it still
  can't, the builder puts your app back exactly as it was and says so.
- **Projects:** click the app's name at the top left to switch apps or add one. Paste a GitHub link
  (and, if it has one, its live site address), press **Add and open**, and the builder copies it and
  shows its preview. Each app keeps its own chat, history and files, in `workspace/projects/<name>`.
  **Remove** only takes an app off the list: nothing on
  GitHub changes, and adding it again brings its chat back. **More settings** sets the start command,
  port and live branch for apps that need something other than `npm start`, port 3000 and the
  repo's main branch.

- The builder keeps its own copy of your app in a work folder and runs it there, so the preview
  is a real, running copy of your app.
- The preview never gets your live site's database address (`DATABASE_URL` is always removed).
- Each request goes to **Claude Code**, signed in with your own Claude plan (no API key).
  While it works, one line shows what it is doing right now; afterwards you can open it to see every step.
- Under each reply is an **estimated value** in dollars: what that change would cost at Claude's
  pay-as-you-go prices, as Claude Code reports it. Your plan covers it, so you are not charged this.
- **Record** (above the preview) films the preview while you click around, like a screen recorder.
  Chrome asks once whether it may share this tab; the button then reads **■ Stop** with a timer.
  Press it to finish and you get an MP4 in the chat with a Download link.
- **Videos from Claude:** ask in Build for a walkthrough or demo video. Claude makes a page that plays
  by itself and films it in a hidden copy of Google Chrome, so Chrome must be installed.
- **Files** (top bar) keeps everything the builder makes for you, like those videos, with Play,
  Download and Delete. Files stay in `workspace/files` on the builder's computer and are never published with the app.
- **Go live** puts your changes on the live site in one click, after you confirm. It publishes them
  (below), joins in anything newer on `main`, and puts them on `main`. If your app is hosted somewhere
  that rebuilds from `main` (like Render or Netlify), the live site updates by itself, usually within
  a few minutes. If your changes clash with newer changes on `main`, nothing goes live and it tells you.
- **Go live on Vercel** (apps started in the builder): the first time, the builder asks you to
  connect Vercel by pasting an access token from your Vercel account settings (it stays on this
  computer and Claude Code can't open it). After the change is on `main`, the builder sends the code
  to your own Vercel, with the app's database and test payment settings, waits for the build, and
  gives you the live address. `.env` files are never sent. If the build fails on Vercel, your live
  site stays as it was and the reason is shown.
- **Web address** (after the first Go live on Vercel): type a web address you own, like
  myshop.com. The builder adds it to your Vercel project and shows the exact records to add at the
  company you bought it from, then **Check again** tells you when it works.
- **Publish** saves the changes on a branch such as `builder/make-the-book-button-green-2026-11-27`
  and opens a pull request into `main` for you to review on GitHub. Nothing reaches the live site
  until you merge it (or press Go live).
- **Start fresh** (after you merge) gets the latest `main` and starts a new branch.
  It throws away changes you haven't published, so it asks first.

## Or run it on your own laptop

The browser version above is the easy way. This is for running it on a Mac or PC instead.

### First-time setup on your laptop

You need four things installed once. Each check is a command you type in Terminal.

| What | Why | Check it's there |
| --- | --- | --- |
| Node.js 22 (from nodejs.org, the "22" version) | Runs the builder | `node --version` shows v22 |
| git | Copies the code and publishes it | `git --version` |
| Claude Code | Makes the changes | `claude --version` |
| GitHub CLI (optional) | Lets Publish open the pull request for you | `gh --version` |
| Google Chrome | Films the videos (hidden, with a blank profile, never yours) | open it once from Applications |

1. Install Claude Code with its own installer (don't use `sudo`):
   `curl -fsSL https://claude.ai/install.sh | bash`, then type `claude`
   and sign in with your Claude account once. Type `/exit` to leave.
   If `claude` then says "command not found", run
   `echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zshrc` and `source ~/.zshrc`.
2. Optional, GitHub CLI: install it, then run `gh auth login` and choose GitHub.com.
   Without it, Publish gives you a link and you click **Create pull request** on GitHub yourself.
3. Get the builder: `git clone https://github.com/gmorag1/petalship` then `cd petalship`.
4. Install its helper packages: `npm install`. This also downloads ffmpeg, the free tool that
   turns the recording into an MP4 (about 50 to 80 MB). Run it again after an update that adds packages.

## Start it

```
npm start
```

Then open http://localhost:4000 in your browser and, under **Projects**, start a new app or add one
you already have. Stop it with Control-C in Terminal.

It only answers your own laptop, so there's no password on this setup.

## Settings

You can skip this: the builder works without any of these. They are environment variables that open
one app first; apps you add in the page get their own settings there.

| Setting | Default | What it does |
| --- | --- | --- |
| `PROJECT_REPO` | (none) | A repo to open first |
| `PROJECT_BASE_BRANCH` | `main` | The live branch pull requests go into |
| `PROJECT_START` | `npm start` | How to run the app |
| `PROJECT_PORT` | `3000` | Where the app listens |
| `PROJECT_ENV` | (none) | Extra settings for the preview (`DATABASE_URL` is always removed) |
| `PROJECT_LIVE_URL` | (none) | The live site, shown when you press Go live |
| `PORT` | `4000` | Where the builder itself listens |

Example: `PORT=4100 npm start`.

## What Claude Code may do on your laptop

It can read and edit files in the copied project, run the app's tests, install its packages,
look at what changed, and run `record-video` to film a page of the app. Any other command is refused rather than run. It never commits or pushes;
the builder does that when you press Publish.

## For developers

- `npm test` runs the whole loop (open, change, preview, publish, start fresh) against a sample app
  with a stand-in for Claude Code. Nothing leaves the computer.
- Code: `server/project.js` is the loop, `server/agent.js` runs Claude Code,
  `server/sandbox/` runs the app's commands, `web/` is the page.

## License

Petalship is free and open source under the [GNU Affero General Public License v3](LICENSE) (AGPL-3.0).
You can use, change and share it. If you change it and offer it to others, including as a hosted service,
you have to share your changes under the same license. The apps you build with it are yours.
