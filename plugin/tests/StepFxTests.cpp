// STEP as data (shared/contract.ts § STEP): step.setGrid keeps the grid alone, step.dice deals the
// grid and the rows' parameters in one go, and the grid is anchored to the transport's ppq 0.
// shared/golden pins normalize and the dice against shared/step-fx.ts.

#include "Harness.h"
#include "Test.h"

using namespace dfx;
using dfxtest::json;
using dfxtest::run;

TEST_CASE ("step: step.setGrid sets the steps, the rate and the rows' steps, normalized, and never a row's parameters")
{
    dfxtest::Host host;
    run (host.state, json (R"({"type":"param.set","id":"step.filter.amount","value":0.9})"));
    CHECK_EQ (run (host.state, json (R"({"type":"step.setGrid","grid":{"steps":16,"rate":"1/16","rows":{"tape":[3],"reverse":[3,4],"repeat":[3,4,5,99,2.5],"filter":[0]}}})")), std::string());
    const auto fx = host.state.stepFx();
    CHECK_EQ (fx.row (StepKind::tape).steps, 1u << 3);
    CHECK_EQ (fx.row (StepKind::reverse).steps, 1u << 4);   // 3 is tape's
    CHECK_EQ (fx.row (StepKind::repeat).steps, 1u << 5);    // 3 and 4 taken, 99 and 2.5 dropped
    CHECK_NEAR (fx.row (StepKind::filter).amount, 0.9, 1e-6);
    CHECK_EQ (run (host.state, json (R"({"type":"step.setGrid"})")), std::string ("step.setGrid needs a grid"));
}

TEST_CASE ("step: step.dice deals diceStepFx on the current grid: the grid, every row on, and the dealt rows' parameters")
{
    dfxtest::Host host;
    run (host.state, json (R"({"type":"param.set","id":"step.gate.on","value":0})"));
    CHECK_EQ (run (host.state, json (R"({"type":"step.dice","seed":12345,"density":0.5,"group":"drums"})")), std::string());
    const auto want = diceStepFx (12345, 0.5, [] { StepFx f; f.row (StepKind::gate).on = false; return f; }(), "drums");
    CHECK (host.state.stepFx() == want);
    CHECK (host.state.stepFx().row (StepKind::gate).on);
    CHECK (hasStepFx (host.state.stepFx()));

    CHECK_EQ (run (host.state, json (R"({"type":"step.dice","seed":1,"density":0.5,"group":"strings"})")), std::string ("Unknown group strings"));
    CHECK_EQ (run (host.state, json (R"({"type":"step.dice","seed":1.5,"density":0.5,"group":"bass"})")),
              std::string ("step.dice needs a whole seed (0..2^32-1) and a density"));
}

TEST_CASE ("step: the grid is anchored to ppq 0: step g plays wherever floor(ppq / stepBeats) mod steps is g")
{
    StepFx fx;
    CHECK_EQ (stepAt (fx, 0), 0);
    CHECK_EQ (stepAt (fx, 0.25), 1);
    CHECK_EQ (stepAt (fx, 3.99), 15);
    CHECK_EQ (stepAt (fx, 4), 0);
    CHECK_EQ (stepAt (fx, 4.5 + 1e-12), 2);
    fx.steps = 32;
    fx.rate = StepRate::eighth;
    CHECK_EQ (stepAt (fx, 15.9), 31);
    CHECK_EQ (stepAt (fx, 16), 0);
    // Before ppq 0 the pattern runs backwards as it runs forward (shared/golden/step-at.json).
    CHECK_EQ (stepAt (fx, -3), 26);
}
