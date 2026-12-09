#!/usr/bin/env python3
"""Original source command for Synthesis Story Review. See https://storyreview.synthesiswork.org/."""
import sys

if __package__:
    from .story_review import main
else:
    from story_review import main

if __name__ == "__main__":
    print("SlopCheck is now Synthesis Story Review. Use synthesis-story-review. "
          "https://storyreview.synthesiswork.org/", file=sys.stderr)
    raise SystemExit(main())
