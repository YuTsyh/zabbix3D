"""Symbolic checks of small domain models. Run with z3-solver 4.13.4.0.
The TypeScript properties separately exercise the implementation.
"""
from z3 import And, Bool, If, Ints, Not, Or, Reals, Solver, sat, unsat


def check(name, premises, conclusion, expected=unsat):
    # A valid implication has satisfiable premises and no counterexample.
    solver = Solver()
    solver.set(timeout=10000)
    solver.add(*premises)
    if solver.check() != sat:
        raise RuntimeError("Invalid assumptions: " + name)
    solver.add(Not(conclusion))
    result = solver.check()
    if result != expected:
        raise AssertionError((name, result, solver.model() if result == sat else ""))
    print(name, "proved" if result == unsat else solver.model())


# rackPlacement.ts. Intervals are closed and sorted by starting unit.
a, b, c, h, k, limit, u = Ints("a b c h k limit u")
span = [1 <= a, a <= b, h > 0, k > 0]
check("bounds cover every occupied unit", [a >= 1, h > 0, a-1+h <= limit, a <= u, u < a+h],
      And(u >= 1, u <= limit))
check("accepted neighbours have no common unit", span + [a-1+h < b],
      Not(And(a <= u, u < a+h, b <= u, u < b+k)))
check("rejected neighbours both occupy b", span + [a-1+h >= b],
      And(a <= b, b < a+h, b < b+k))
check("separation extends to every later start", span + [a-1+h < b, b <= c], a-1+h < c)

# selectionGesture.ts. -1 represents the unlocked state. The last two checks
# are the induction step for every subsequent event in an arbitrary gesture.
lock, hit = Ints("lock hit")
nxt = If(lock == -1, hit, lock)
check("first hit locks", [lock == -1, hit >= 0], nxt == hit)
check("a lock is stable", [lock >= 0, hit >= 0], nxt == lock)
check("only the winning ID can repeat", [lock >= 0, hit >= 0], (nxt == hit) == (lock == hit))

# metrics.ts. The status ranks are OK=0, UNKNOWN=1, WARNING=2, CRITICAL=3.
def worst(x, y):
    return If(x > y, x, y)


check("health order independent", [], worst(a,b) == worst(b,a))
check("health grouping independent", [], worst(a,worst(b,c)) == worst(worst(a,b),c))
check("duplicate hosts do not change severity", [], worst(a,a) == a)
check("critical survives any other rank", [a >= 0, a <= 3], worst(a,3) == 3)

# devicePorts.ts. Membership of one particular socket in the growing set.
used, source, target = [Bool(key) for key in ("used", "source", "target")]
mark = Or(used, source, target)
check("occupancy independent of wire direction", [], mark == Or(used, target, source))
check("free iff absent at both ends and in the prefix", [],
      Not(mark) == And(Not(used), Not(source), Not(target)))
check("one-sided occupancy would miss target-only cables", [],
      Or(used, source) == mark, sat)

# NameplateLayout.tsx. Exact real arithmetic, after packing a sorted column.
# The original compression step fails when the proposed endpoints cross.
start, end, lo, hi, x, y, height = Reals("start end lo hi x y height")
order = [lo <= x, x < y, y <= hi, height > 0]
scale = (end-start)/(hi-lo)
check("old clipped span could invert the stack", order + [start > end],
      height*scale > 0, sat)
safe = If(end > start, scale, 1)
check("revised scale is positive", order, height*safe > 0)
check("revised order is strictly increasing", order, (y-x)*safe > 0)

# connectionGraph.ts. The cut sets partition downstream devices.
down, survives = Bool("down"), Bool("survives")
lost, alternate = And(down, Not(survives)), And(down, survives)
check("outage classes are exclusive and exhaustive", [],
      And(Not(And(lost, alternate)), Or(lost, alternate) == down))

# operations.ts. A contract that also alarms must not duplicate a priority row.
alert, due = Bool("alert"), Bool("due")
copies = If(alert, 1, 0) + If(And(due, Not(alert)), 1, 0)
check("one priority row per qualifying unique ID", [], copies == If(Or(alert,due), 1, 0))

# devicePorts.ts. Rotation on the XZ plane preserves offset lengths.
dx, dz, cs, sn = Reals("dx dz cs sn")
check("yaw preserves squared port offset", [cs*cs + sn*sn == 1],
      (dx*cs+dz*sn)**2 + (dz*cs-dx*sn)**2 == dx*dx+dz*dz)
