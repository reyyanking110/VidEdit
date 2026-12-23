"""Local operator commands. Passwords are prompted, never passed in argv/logs."""

import argparse
from getpass import getpass

from sqlalchemy import select

from .auth import PASSWORDS
from .contracts import Credentials
from .database import session_scope
from .models import User


def create_user(email: str, password: str) -> str:
    credentials = Credentials(email=email, password=password)
    with session_scope() as db:
        if db.scalar(select(User).where(User.email == credentials.email)):
            raise ValueError("An account already exists for this email; nothing was changed.")
        user = User(email=credentials.email, password_hash=PASSWORDS.hash(credentials.password))
        db.add(user)
        db.flush()
        return str(user.id)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    create = sub.add_parser(
        "create-user", help="Create an account while public signup stays disabled."
    )
    create.add_argument("email")
    args = parser.parse_args()
    password = getpass("New account password (12–128 characters): ")
    if password != getpass("Confirm password: "):
        raise SystemExit("Passwords did not match; nothing was changed.")
    try:
        user_id = create_user(args.email, password)
    except ValueError as error:
        # Validation errors must not echo the supplied password.
        raise SystemExit(
            "Could not create the account. Check the email, password length and whether the account already exists."
        ) from error
    print(f"Account {user_id} created. Public registration configuration was not changed.")


if __name__ == "__main__":
    main()
