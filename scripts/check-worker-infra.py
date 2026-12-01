"""Run the worker's scoped CloudFormation Guard policies (no AWS API calls)."""
import json
from pathlib import Path
from guardpycfn import validate_with_guard

root = Path(__file__).resolve().parents[1]
template = (root / "infra/aws/worker.cloudformation.json").read_text()
rules = (root / "infra/aws/worker.guard").read_text()
result = validate_with_guard(template, rules, verbose=True)
checks = result.get("result", {}).get("children", [])
summary = [node.get("container", {}).get("RuleCheck", {}) for node in checks]
passed = bool(result.get("success")) and len(summary) == 5 and all(item.get("status") == "PASS" for item in summary)
print(json.dumps({"passed": passed, "rules": summary}, indent=2))
raise SystemExit(0 if passed else 1)
