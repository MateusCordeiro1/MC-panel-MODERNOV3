{
  pkgs, ...
}: {
  # Which nixpkgs channel to use.
  channel = "stable-23.11"; # Or "unstable"

  # A list of packages to have available in the environment.
  packages = [
    pkgs.nodejs_20 # Node.js 20
    pkgs.git # Git
  ];
}