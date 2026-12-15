# Deploy

One Debian-like host with systemd, behind Caddy. The playbook doesn't touch Caddy.

| Variable | Default |
|---|---|
| `peanuts_hosts` | `peanuts` (host or group) |
| `peanuts_src` | `..` from the playbook |
| `peanuts_goarch` | `amd64` |
| `peanuts_port` | `8091` |
| `peanuts_web_dir` | `/var/www/peanuts-sync` |

```
ansible-playbook -i <inventory> deploy/playbook.yml -e peanuts_hosts=<host> -K
```

Building needs Go (see `mise.toml`) and Node 24 on the controller. Then merge `Caddyfile.example` into your Caddyfile, with your domain, port and web directory, and reload Caddy. The app needs a domain of its own, at its root: the API paths are fixed and the `__Host-` cookie needs HTTPS and `Path=/`.

## People

On the host:

```
p() { sudo -u peanuts /usr/local/bin/peanuts-server -db /var/lib/peanuts/peanuts.db "$@"; }
p people add <name>
p codes <name>
```

`people add` also creates the personal space. Codes last 10 minutes. To share a ledger, give access to the space ID its members dialog shows: `p access <space> <name> write`, or `none` to revoke. Also: `people`, `devices`, `revoke <device>`.

## Backups

Daily in `/var/lib/peanuts/backups`, newest 14 kept. **Add the upload** in `files/peanuts-backup`. Run one now with `sudo systemctl start peanuts-backup`.

Test one without touching the live database:

```
d=$(sudo -u peanuts mktemp -d)
sudo -u peanuts /usr/local/bin/peanuts-server -db "$d/test.db" restore /var/lib/peanuts/backups/<file>
sudo -u peanuts /usr/local/bin/peanuts-server -db "$d/test.db" people
sudo rm -r "$d"
```

It reports that there is no database to replace, and lists the devices. Restore for real:

```
sudo systemctl stop peanuts-backup.timer peanuts
p restore /var/lib/peanuts/backups/<file>
sudo systemctl start peanuts peanuts-backup.timer
```

Check the listed devices, and revoke those that shouldn't be there. Clients then push what they have. Never copy a backup into place by hand.
