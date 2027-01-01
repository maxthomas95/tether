# Tether Next

Tether Next is a preview build of the `next` branch. It lets new features be used every day while `main` takes only fixes for the coming release.

## How it stays separate

`TETHER_CHANNEL=next` at build time selects the identity in `src/shared/app-channel.ts`. Tether Next runs beside an installed Tether because it has its own:

- name, icon and taskbar group
- profile folder (`%APPDATA%\Tether Next`), so environments and settings are set up once more there
- CLI hook entries and environment variables, so neither copy removes the other's hooks or receives its events

It leaves Codex's single `notify` slot to the installed Tether. Codex sessions in Tether Next use output-based status unless **Codex lifecycle hooks** is on.

Tether Next never checks GitHub Releases, and its builds are never published there. Published prereleases of any kind are offered to everyone on the beta channel, which is why there is no alpha release.

## Install and update

Each push to `next` runs `.github/workflows/next-build.yml`, which tests, packages and smokes the app and keeps the result as a workflow artifact for 30 days.

```powershell
./scripts/install-next.ps1
```

The script needs the GitHub CLI. It downloads the latest passing build, replaces `%LOCALAPPDATA%\Programs\Tether Next`, and starts it. The app adds its own Start menu shortcut. About shows the commit of the build.

To uninstall, quit it and delete that folder, `%APPDATA%\Tether Next`, and the Start menu shortcut.

## Branch rules

- New features go to `next`. Fixes go to `main`, and `main` is merged into `next` often.
- After the release, features move to `main` through a normal pull request. The channel itself can stay.
- The repository is public, so the branch is visible to anyone, and anyone signed in to GitHub can download its builds.
