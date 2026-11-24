# Third-party notices

## aidan-pf/runna-intervals

https://github.com/aidan-pf/runna-intervals (commit 5586b97)

Cadence does not include this project's code. `packages/core/src/runna/ics-workout-parser.ts`
is a new TypeScript implementation whose knowledge of Runna's calendar-event wording
(header line, step phrasing, "N reps of:" and "Repeat the following Nx:" blocks,
walking rests, app-link footer) was derived from that project's parser and tests.
The synthetic fixture `packages/core/fixtures/synthetic-runna-half.ics` follows the
same documented format.

    MIT License
    
    Copyright (c) 2026 aidan-pf
    
    Permission is hereby granted, free of charge, to any person obtaining a copy
    of this software and associated documentation files (the "Software"), to deal
    in the Software without restriction, including without limitation the rights
    to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
    copies of the Software, and to permit persons to whom the Software is
    furnished to do so, subject to the following conditions:
    
    The above copyright notice and this permission notice shall be included in all
    copies or substantial portions of the Software.
    
    THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
    IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
    FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
    AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
    LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
    OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
    SOFTWARE.
