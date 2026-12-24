"""Set the optional AC100 login on the console host, without shell history."""
import getpass
import ipaddress
import json
import os
from pathlib import Path
import sys
import tempfile


def main():
    directory = Path(__file__).resolve().parent / "data"
    site = json.loads((directory / "site.json").read_text())
    address = ipaddress.IPv4Address(sys.argv[1])
    if address not in ipaddress.ip_network(site["lanSubnet"]) or not address.is_private:
        sys.exit("Expected a private controller address on the configured LAN.")
    username = input("TL-AC100 username: ").strip()
    password = getpass.getpass("TL-AC100 password: ")
    if not username or not password or password != getpass.getpass("Confirm password: "):
        sys.exit("Missing username or password mismatch. No changes made.")
    with tempfile.NamedTemporaryFile(mode="w", dir=directory, delete=False) as f:
        json.dump(dict(address=str(address), username=username, password=password), f)
    os.replace(f.name, directory / "ac100.json")
    print("Saved data/ac100.json (0600).")


if __name__ == "__main__":
    main()
