"""Branch reference data for `python manage.py seed_branches`.

Only confirmed details are filled in. Street address, postcode, phone and email are
blank until the business supplies them (add them here and run
`seed_branches --update`, or edit them in Branch Management once it exists).
"""

BRANCHES: list[dict[str, str]] = [
    {
        "code": "GLO",
        "name": "Gloucestershire",
        "slug": "gloucestershire",
        "city": "",
        "region": "Gloucestershire",
        "country": "GB",
        "timezone": "Europe/London",
        "currency": "GBP",
    },
    {
        "code": "RED",
        "name": "Redhill",
        "slug": "redhill",
        "city": "Redhill",
        "region": "Surrey",
        "country": "GB",
        "timezone": "Europe/London",
        "currency": "GBP",
    },
]
