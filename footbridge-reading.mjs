// Worked five-level reading of a purpose-written guide. The source comparisons come from the saved model reply.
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
        "reason": "Pedestrians learn when to use the signed Dock Street route, that it has no steps, and how much extra time to allow.",
        "nextStep": "Keep the hours and the step-free route together so a reader can plan one trip."
      },
      {
        "id": "contribution",
        "rating": "Strong",
        "paragraph": 1,
        "quote": "take the signed route along Dock Street. It's step-free. Leave ten minutes earlier than usual.",
        "reason": "The writer brings the route, accessibility and travel time together for someone planning a crossing.",
        "nextStep": "Keep the directions in walking order, from finding the signs to allowing extra time."
      },
      {
        "id": "specificity",
        "rating": "Standout",
        "paragraph": 1,
        "quote": "Between 7 a.m. and noon, take the signed route along Dock Street.",
        "reason": "The hours tell a pedestrian when to turn. Naming the signs on Dock Street also tells them what to look for once they are there.",
        "nextStep": "Keep “signed” in the directions. The street name alone would leave someone looking for the turn."
      },
      {
        "id": "clarity",
        "rating": "Mixed",
        "paragraph": 1,
        "quote": "Walking across Mill Street on Tuesday morning?",
        "reason": "The opening could send someone who crosses Mill Street at ground level on an unnecessary detour.",
        "nextStep": "Name the Mill Street footbridge in the first sentence so readers can tell whether the closure affects them."
      },
      {
        "id": "engagement",
        "rating": "Strong",
        "paragraph": 1,
        "quote": "It's step-free. Leave ten minutes earlier than usual.",
        "reason": "The short sentences give a reader looking for an accessible route a quick answer.",
        "nextStep": "Keep the step-free detail in its own sentence so someone scanning on a phone can find it."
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
