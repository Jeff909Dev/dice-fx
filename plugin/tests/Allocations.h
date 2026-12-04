#pragma once

// Counts the allocations (every form of operator new, which Allocations.cpp replaces for the whole
// test binary) made on this thread while it lives.

namespace dfxtest
{

class CountAllocations
{
public:
    CountAllocations();
    ~CountAllocations();
    long count() const;
};

} // namespace dfxtest
