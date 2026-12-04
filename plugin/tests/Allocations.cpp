// Every operator new of the test binary, counted while a scope asks (Allocations.h): the realtime
// tests run processBlock inside one and fail on any allocation.

#include "Allocations.h"

#include <algorithm>
#include <cstdlib>
#include <new>

namespace dfxtest
{
    namespace
    {
        thread_local bool counting = false;
        thread_local long counted = 0;
    }

    CountAllocations::CountAllocations() { counting = true; counted = 0; }
    CountAllocations::~CountAllocations() { counting = false; }
    long CountAllocations::count() const { return counted; }
}

namespace
{
    void* allocate (std::size_t size)
    {
        if (dfxtest::counting)
            ++dfxtest::counted;
        if (void* p = std::malloc (size == 0 ? 1 : size))
            return p;
        throw std::bad_alloc();
    }

    void* allocateAligned (std::size_t size, std::align_val_t align)
    {
        if (dfxtest::counting)
            ++dfxtest::counted;
        void* p = nullptr;
        if (posix_memalign (&p, std::max (sizeof (void*), (std::size_t) align), size == 0 ? 1 : size) == 0)
            return p;
        throw std::bad_alloc();
    }
}

void* operator new (std::size_t size) { return allocate (size); }
void* operator new[] (std::size_t size) { return allocate (size); }
void* operator new (std::size_t size, const std::nothrow_t&) noexcept { try { return allocate (size); } catch (...) { return nullptr; } }
void* operator new[] (std::size_t size, const std::nothrow_t&) noexcept { try { return allocate (size); } catch (...) { return nullptr; } }
void* operator new (std::size_t size, std::align_val_t align) { return allocateAligned (size, align); }
void* operator new[] (std::size_t size, std::align_val_t align) { return allocateAligned (size, align); }
void operator delete (void* p) noexcept { std::free (p); }
void operator delete[] (void* p) noexcept { std::free (p); }
void operator delete (void* p, std::size_t) noexcept { std::free (p); }
void operator delete[] (void* p, std::size_t) noexcept { std::free (p); }
void operator delete (void* p, std::align_val_t) noexcept { std::free (p); }
void operator delete[] (void* p, std::align_val_t) noexcept { std::free (p); }
void operator delete (void* p, std::size_t, std::align_val_t) noexcept { std::free (p); }
void operator delete[] (void* p, std::size_t, std::align_val_t) noexcept { std::free (p); }
