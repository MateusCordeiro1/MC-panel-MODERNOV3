
module.exports = {
  apps : [{
    name   : "mcp-panel",
    script : "server.js",
    watch: true,
    ignore_watch: ["node_modules", "*.log", "servers/*"],
    watch_options: {
      "followSymlinks": false
    },
    env: {
      "NODE_ENV": "development",
    },
    env_production: {
       "NODE_ENV": "production"
    }
  }]
}
