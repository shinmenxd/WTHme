# Wthme download website

This folder contains the public download page for Wthme. It is plain HTML,
CSS and JavaScript, with no build step and no analytics or external fonts.

## Publish it on GitHub Pages

The repository includes `.github/workflows/pages.yml`, which publishes this
`website/` folder. GitHub Pages cannot deploy an arbitrary branch folder such
as `/website` directly, so the workflow is the clean way to keep the site in
its own folder.

One setting needs to be switched on in GitHub:

1. Open the repository on GitHub.
2. Go to **Settings → Pages**.
3. Under **Build and deployment**, set **Source** to **GitHub Actions**.
4. Push to `main`, or run the **Publish download website** workflow manually
   from the **Actions** tab.

The site will then be available at:

<https://shinmenxd.github.io/wthme/>

After that, changes pushed to `website/` on `main` publish automatically.

## Use another static host

Upload or point the host at the contents of this `website/` folder. No server
code or build command is needed.

## Downloads

The page contains verified links to the v1.3.0 desktop builds. When opened,
its small script also checks the latest GitHub release and updates the version,
file sizes and download URLs if a newer release is available. If GitHub cannot
be reached, the links already in `index.html` remain in place.

Future desktop releases should keep the current asset naming pattern, for
example `Wthme-<version>-win-x64-setup.exe`, so the page can find them.
