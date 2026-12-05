"""Calculate a chat review's equal-weight average and lowest dimensions offline."""
import argparse
import json


DIMENSIONS = ("Reader value", "Contribution", "Specificity", "Clarity", "Engagement")


def points(value):
    if value == "-":
        return None
    if not value.isascii() or not value.isdigit() or len(value) > 3 or int(value) > 100:
        raise argparse.ArgumentTypeError("use a whole number from 0 to 100, or - for unrated")
    return int(value)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in DIMENSIONS:
        parser.add_argument(name, metavar=name.lower().replace(" ", "-"), type=points)
    ratings = vars(parser.parse_args())
    assessed = [value for value in ratings.values() if value is not None]
    minimum = min(assessed, default=None)
    print(json.dumps({
        "ratings": ratings,
        "average": sum(assessed) / len(DIMENSIONS) if len(assessed) == len(DIMENSIONS) else None,
        "lowest": [name for name, value in ratings.items() if value is not None and value == minimum],
    }))


if __name__ == "__main__":
    main()
