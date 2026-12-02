// Purpose-written guide and saved model reply used in the public tutorial.
export const footbridge = {
  "input": {
    "draft": "Walking across Mill Street on Tuesday morning? Between 7 a.m. and noon, take the signed route along Dock Street. It's step-free. Leave ten minutes earlier than usual.",
    "genre": "Service notice",
    "source": {
      "name": "Works Notice 14, Mill Street footbridge",
      "text": "The Mill Street footbridge will close on Tuesday from 7 a.m. until noon.\n\nThe signed route along Dock Street is step-free. Allow ten extra minutes on foot."
    }
  },
  "reply": {
    "genre": "Service notice",
    "profile": [
      {
        "id": "reader-value",
        "rating": "Strong",
        "paragraph": 1,
        "quote": "Between 7 a.m. and noon, take the signed route along Dock Street. It's step-free. Leave ten minutes earlier than usual.",
        "reason": "Pedestrians learn when to use the signed Dock Street route, that it has no steps, and how much extra time to allow."
      },
      {
        "id": "contribution",
        "rating": "Strong",
        "paragraph": 1,
        "quote": "take the signed route along Dock Street. It's step-free. Leave ten minutes earlier than usual.",
        "reason": "The notice turns the works information into a short set of directions that puts route choice, accessibility, and travel time together."
      },
      {
        "id": "specificity",
        "rating": "Strong",
        "paragraph": 1,
        "quote": "Between 7 a.m. and noon, take the signed route along Dock Street.",
        "reason": "The exact hours, street name, and reference to signs make the detour easy to plan and follow."
      },
      {
        "id": "clarity",
        "rating": "Mixed",
        "paragraph": 1,
        "quote": "Walking across Mill Street on Tuesday morning?",
        "reason": "The opening sounds like it applies to anyone crossing Mill Street rather than specifically to people who use the Mill Street footbridge."
      },
      {
        "id": "engagement",
        "rating": "Strong",
        "paragraph": 1,
        "quote": "It's step-free. Leave ten minutes earlier than usual.",
        "reason": "Two short sentences give readers quick answers to whether the detour has steps and how much earlier to leave."
      }
    ],
    "findings": [
      {
        "paragraph": 1,
        "quote": "Walking across Mill Street on Tuesday morning?",
        "reason": "Name the Mill Street footbridge and state that it will close so readers know which crossing the detour replaces.",
        "action": "describe-action"
      }
    ],
    "facts": [
      {
        "paragraph": 1,
        "quote": "Between 7 a.m. and noon, take the signed route along Dock Street.",
        "kind": "supported",
        "reason": "The time window matches Tuesday's footbridge closure, and the notice identifies Dock Street as the signed route.",
        "evidence": {
          "paragraph": 1,
          "quote": "The Mill Street footbridge will close on Tuesday from 7 a.m. until noon."
        }
      },
      {
        "paragraph": 1,
        "quote": "It's step-free.",
        "kind": "supported",
        "reason": "The works notice confirms that the signed route along Dock Street has no steps.",
        "evidence": {
          "paragraph": 2,
          "quote": "The signed route along Dock Street is step-free."
        }
      },
      {
        "paragraph": 1,
        "quote": "Leave ten minutes earlier than usual.",
        "kind": "supported",
        "reason": "The works notice advises pedestrians to allow ten extra minutes.",
        "evidence": {
          "paragraph": 2,
          "quote": "Allow ten extra minutes on foot."
        }
      }
    ]
  }
};
