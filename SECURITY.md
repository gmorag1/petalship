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
key, to turn on row level security for every table, and to change the database by adding things
rather than renaming or deleting them. In any app with sign-in or more than one user, each person
sees and changes only their own data by default. Data meant for everyone, like a menu or a price
list, stays readable by all.

**Each person can only reach their own data.** "Anyone signed in can read bookings" keeps strangers
out, but lets every customer read every other customer's bookings. It's the most common gap in
generated apps, so the security check that runs before Publish and Go live tests for it on the app's
real database. It signs in as a made-up new user who owns nothing, and as a visitor who isn't signed
in, and tries to read, change and delete each table's rows. Every change it tries is undone straight
away, inside the database, so your data is never touched. Anything it reaches belongs to someone
else. Petalship then has Claude fix the rules, runs the check again, and only stops the Publish or Go
live if something is still open. A table with no rows yet has nothing to try, so its rules are read
instead. The change and delete tries are skipped if the database has an add-on (`http` or `dblink`)
that could reach the internet from a trigger before the undo.

**Your data is not changed behind your back.** Before Petalship runs a database change that would
delete, rename or reshape data already in the app (dropping a table or field, renaming one, changing
its type, emptying a table, or deleting or rewriting rows), it shows what would change and how many
rows it reaches, and waits for Go ahead. It then copies each table it touches into a
`petalship_backup` schema in the same database, with row level security on and no access for the
app's public key, keeps the newest 3 copies of each table, and offers Restore data. Cancel leaves the
database as it is. The free Supabase plan has no backups of its own, so these copies are the only
ones unless you make your own.

## What it can't do

- The own-data test only tries tables in the `public` schema, and doesn't try adding rows in someone
  else's name; for that it reads the rules instead. Pages that read data through the app's own server
  code are covered by the stranger test, not this one.
- Anything running in your codespace or on your laptop runs as you, so a harmful package could still
  read files on that computer. That is true of any computer you write code on. Add packages you trust.
- The safety check catches common mistakes, not every one. Review a pull request before you merge it.
- The data check reads the database change itself. A change hidden inside a function that runs later,
  or data deleted by the app's own code, is not caught. Restore data puts back the copy saved before
  the change; it can't bring back anything older than the newest 3 copies.
- Don't make the builder's port public, and don't share its "another browser" link.

## Reporting a problem

Please report a security problem privately with the **Report a vulnerability** button on this
repository's **Security** tab, not in a public issue.
