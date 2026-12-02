# Security

Petalship runs Claude Code on your own code, with your own GitHub and Claude sign-ins, so it is
built to keep those safe. Here is what it does, and what it can't do.

## What it does

**Only you can open it.**
- On a laptop it only answers the laptop itself, and refuses web pages that try to reach it by a
  trick name ("DNS rebinding").
- In a codespace its addresses are private to your GitHub account, and it also locks itself to the
  first browser that opens it. Another browser of yours joins with the link printed in the
  codespace's Terminal tab.
- On a server, it needs a password. After 10 wrong tries it waits 15 minutes.
- Every action button needs a request only the builder's own page can send, so other websites
  can't press them for you.

**Your sign-ins stay out of your app.**
- Your app, the packages it installs and Claude Code's commands never see the builder's GitHub key,
  password or cloud keys.
- GitHub's key goes to git through its environment, never on a command line and never saved to disk.
- Claude Code may not read your Claude, GitHub, SSH or cloud sign-in folders, change the builder's
  own code, or change git's settings for your app.
- The builder never runs your app's git hooks, so code in an app can't run itself through git.
- The builder's GitHub sign-in can't change GitHub Actions files, which can read a repo's stored secrets.
- It always uses your Claude plan, never an API key.

**A safety check before anything leaves.** Before Publish or Go live, it reads exactly what is about
to go to GitHub and stops if it finds:
- a secret key (GitHub, Claude, Stripe, AWS, Google, Slack, OpenAI, private keys, Supabase's admin key)
- a `.env` file
- a Supabase table without row level security, or a rule that lets anyone change or delete data

**New apps start safe.** Claude is told to keep keys out of the code, to use only Supabase's public
key, and to turn on row level security for every table.

## What it can't do

- Anything running in your codespace or on your laptop runs as you, so a harmful package could still
  read files on that computer. That is true of any computer you write code on. Add packages you trust.
- The safety check catches common mistakes, not every one. Review a pull request before you merge it.
- Don't make the builder's port public, and don't share its "another browser" link.

## Reporting a problem

Please report a security problem privately with the **Report a vulnerability** button on this
repository's **Security** tab, not in a public issue.
