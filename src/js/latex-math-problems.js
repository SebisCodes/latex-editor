/**
 * The problems of math that KaTeX cannot read, as plain sentences at their place in the code.
 *
 * buildMathProblem() runs these steps:
 *   1. find the cause in the math KaTeX read: the token KaTeX names, or for an open \left, {
 *      or \begin the one that is never closed, or the command that lacks an argument;
 *   2. write the message that says what is wrong and what to do;
 *   3. find that token in the code after the math's opening and outside comments, counting its
 *      earlier occurrences in the math, so the problem marks the token itself (else the start
 *      of the math).
 */

/** How far after the start of the math the token is searched in the code, in characters. */
const SEARCH_MARGIN = 400;
/** The opening of math in the code: $$, $, \[, \( or \begin{name}. */
const MATH_OPENING = /^(?:\$\$|\$|\\\[|\\\(|\\begin\s*\{[^}]*\})/;
/** How many characters at the start of the math are read for its opening. */
const OPENING_LOOKAHEAD = 80;
/** A line start up to a place that holds a comment sign: the place is inside a comment. */
const COMMENT_BEFORE = /(^|[^\\])%/;
/** The closing sign for each opening sign of \left. */
const RIGHT_SIGNS = { '(': ')', '[': ']', '\\{': '\\}', '\\lbrace': '\\rbrace', '|': '|', '\\|': '\\|', '\\langle': '\\rangle', '\\lvert': '\\rvert', '\\lVert': '\\rVert', '\\lfloor': '\\rfloor', '\\lceil': '\\rceil', '.': '.' };
/** A control word or a control symbol. */
const COMMAND = /^\\(?:[A-Za-z]+|.)/;
/** A \left or \right with its sign. */
const DELIMITER_COMMAND = /\\(left|right)(?![A-Za-z])\s*(\\[A-Za-z]+|\\.|.)?/g;
/** An \begin or \end with its environment's name. */
const ENVIRONMENT_COMMAND = /\\(begin|end)\s*\{([^}]*)\}/g;

/**
 * A problem of math, before it is added to the document.
 * @typedef {object} MathProblem
 * @property {number} pos - the offset in the code.
 * @property {?number} end - the offset after the marked token, null for the start of the math.
 * @property {string} msg - the message for the user.
 */

/**
 * The cause of a KaTeX error in the math it read.
 * @typedef {object} MathCause
 * @property {number} index - where the cause starts in the math.
 * @property {string} token - the text of the cause.
 * @property {string} msg - the message for the user.
 */

/**
 * Returns the problem for a KaTeX error: a plain message and the place of its cause in the code.
 * @param {Error} error - the error KaTeX threw (a ParseError with position and length, or another).
 * @param {string} tex - the math KaTeX read.
 * @param {string} source - the whole LaTeX code.
 * @param {number} mathStart - the offset of the math's start in the code ($, \[ or \begin).
 * @returns {MathProblem} the problem.
 */
export function buildMathProblem(error, tex, source, mathStart) {
    const cause = findMathCause(error, tex);
    if (!cause.token) return { pos: mathStart, end: null, msg: cause.msg };
    const place = findTokenInCode(source, mathStart, tex, cause);
    return place < 0 ? { pos: mathStart, end: null, msg: cause.msg } : { pos: place, end: place + cause.token.length, msg: cause.msg };
}

/**
 * Returns the cause of a KaTeX error in the math and its message.
 * @param {Error} error - the error KaTeX threw.
 * @param {string} tex - the math KaTeX read.
 * @returns {MathCause} the cause; an empty token when its place is unknown.
 */
function findMathCause(error, tex) {
    const raw = String(error.rawMessage || error.message || error).replace(/^KaTeX parse error: /, '').replace(/ at position \d+:[\s\S]*$/, '');
    const index = Number.isFinite(error.position) ? error.position : -1;
    const token = index >= 0 ? getTokenAt(tex, index, error.length) : '';
    if (/^Expected '\\right', got/.test(raw)) return findOpenLeft(tex, raw);
    if (/^Expected 'EOF', got '\\right'/.test(raw)) return { index, token: getTokenAt(tex, index, 0), msg: '\\right without a matching \\left - add \\left before it or remove it' };
    if (/expected '\}'|^Expected '\}', got 'EOF'/.test(raw)) return findOpenBrace(tex, raw);
    if (/^Expected & or \\\\ or \\cr or \\end/.test(raw)) return findOpenBegin(tex, raw);
    let match = /^Undefined control sequence: (\S+)/.exec(raw);
    if (match) return { index, token, msg: `Unknown math command ${match[1]} - check its spelling` };
    match = /^Mismatch: (\\begin\{.*?\}) matched by (\\end\{.*?\})/.exec(raw);
    if (match) return { index, token: getTokenAt(tex, index, 0), msg: `${match[2]} closes ${match[1]} - the names must match` };
    match = /^Expected group as argument to '(.+)'$/.exec(raw);
    if (match) return findCommandBefore(tex, index, match[1], `${match[1]} needs an argument in { }`);
    match = /^Expected group after '([\^_])'$/.exec(raw);
    if (match) return { index, token, msg: `${match[1]} needs something after it - write x${match[1]}{2}` };
    match = /^No such environment: (.+)$/.exec(raw);
    if (match) return findCommandBefore(tex, index, '\\begin', `Unknown math environment ${match[1]}`);
    if (raw === 'Double superscript') return { index, token, msg: 'Two ^ in a row - put the exponent in braces: x^{23} or {x^2}^3' };
    if (raw === 'Double subscript') return { index, token, msg: 'Two _ in a row - put the index in braces: x_{23}' };
    if (raw === "Expected 'EOF', got '}'") return { index, token, msg: 'Extra } in the math - there is no { that it closes' };
    if (raw === "Expected 'EOF', got '&'") return { index, token, msg: '& in math outside an align or a matrix - it only separates columns there' };
    if (raw === "Expected 'EOF', got '\\end'") return { index, token: getTokenAt(tex, index, 0), msg: '\\end without a matching \\begin in the math' };
    match = /^Expected '(.+)', got '(.+)'$/.exec(raw);
    if (match && match[2] !== 'EOF') return { index, token: getTokenAt(tex, index, 0), msg: `Unexpected ${match[2]} in the math - ${match[1]} is expected here` };
    return { index, token, msg: `Math: ${raw}` };
}

/**
 * Returns the token at an index of the math: the length KaTeX gave, else a command with its
 * braced argument (\end{x}) or sign (\right)), else one character.
 * @param {string} tex - the math.
 * @param {number} index - the index.
 * @param {number} [length] - the length KaTeX gave.
 * @returns {string} the token, "" at the end of the math.
 */
function getTokenAt(tex, index, length) {
    const rest = tex.slice(index);
    const environment = /^\\(?:begin|end)\s*\{[^}]*\}/.exec(rest);
    if (environment) return environment[0];
    const delimiter = /^\\(?:left|right)(?![A-Za-z])\s*(?:\\[A-Za-z]+|\\.|.)?/.exec(rest);
    if (delimiter) return delimiter[0];
    if (length > 0) return tex.slice(index, index + length).trimEnd() || tex.slice(index, index + 1);
    const command = COMMAND.exec(rest);
    return command ? command[0] : rest.slice(0, 1);
}

/**
 * Returns the \left that has no \right.
 * @param {string} tex - the math.
 * @param {string} raw - KaTeX's message, kept when no open \left is found.
 * @returns {MathCause} the cause.
 */
function findOpenLeft(tex, raw) {
    const open = [];
    for (const match of tex.matchAll(DELIMITER_COMMAND)) {
        if (match[1] === 'left') open.push(match);
        else open.pop();
    }
    const left = open[open.length - 1];
    if (!left) return { index: -1, token: '', msg: `Math: ${raw}` };
    const sign = left[2] || '';
    const closing = RIGHT_SIGNS[sign] ?? sign;
    return { index: left.index, token: left[0], msg: `${left[0]} has no matching \\right - add \\right${closing} where the bracket ends` };
}

/**
 * Returns the { that is never closed, or else the last command, which lacks an argument.
 * @param {string} tex - the math.
 * @param {string} raw - KaTeX's message, kept when neither is found.
 * @returns {MathCause} the cause.
 */
function findOpenBrace(tex, raw) {
    const open = [];
    for (let index = 0; index < tex.length; index++) {
        if (tex[index] === '\\') { index++; continue; }
        if (tex[index] === '{') open.push(index);
        else if (tex[index] === '}') open.pop();
    }
    if (open.length) return { index: open[open.length - 1], token: '{', msg: 'This { in the math is never closed - add }' };
    const commands = [...tex.matchAll(/\\[A-Za-z]+/g)];
    const last = commands[commands.length - 1];
    if (!last) return { index: -1, token: '', msg: `Math: ${raw}` };
    return { index: last.index, token: last[0], msg: `${last[0]} needs one more argument in { }` };
}

/**
 * Returns the \begin of the math that is never closed.
 * @param {string} tex - the math.
 * @param {string} raw - KaTeX's message, kept when no open \begin is found.
 * @returns {MathCause} the cause.
 */
function findOpenBegin(tex, raw) {
    const open = [];
    for (const match of tex.matchAll(ENVIRONMENT_COMMAND)) {
        if (match[1] === 'begin') open.push(match);
        else open.pop();
    }
    const begin = open[open.length - 1];
    if (!begin) return { index: -1, token: '', msg: `Math: ${raw}` };
    return { index: begin.index, token: begin[0], msg: `\\begin{${begin[2]}} is never closed - add \\end{${begin[2]}}` };
}

/**
 * Returns the last use of a command at or before an index of the math.
 * @param {string} tex - the math.
 * @param {number} index - where KaTeX stopped.
 * @param {string} command - the command, with its backslash.
 * @param {string} message - the message for the user.
 * @returns {MathCause} the cause; an empty token when the command is not found.
 */
function findCommandBefore(tex, index, command, message) {
    const at = tex.lastIndexOf(command, index < 0 ? tex.length : index);
    return at < 0 ? { index: -1, token: '', msg: message } : { index: at, token: getTokenAt(tex, at, command.length), msg: message };
}

/**
 * Returns where a token of the math stands in the code: the same occurrence of the token,
 * searched after the math's opening ($, \[ or \begin{…}) and outside comments.
 * @param {string} source - the whole LaTeX code.
 * @param {number} mathStart - the offset of the math's start in the code.
 * @param {string} tex - the math KaTeX read.
 * @param {MathCause} cause - the cause, with its index in the math.
 * @returns {number} the offset in the code, -1 when it is not found near the math.
 */
function findTokenInCode(source, mathStart, tex, cause) {
    const contentStart = mathStart + (MATH_OPENING.exec(source.slice(mathStart, mathStart + OPENING_LOOKAHEAD)) || [''])[0].length;
    const limit = contentStart + tex.length + SEARCH_MARGIN;
    let occurrence = 0;
    for (let at = tex.indexOf(cause.token); at >= 0 && at < cause.index; at = tex.indexOf(cause.token, at + 1)) occurrence++;
    let place = findTokenOutsideComments(source, cause.token, contentStart);
    for (; place >= 0 && occurrence > 0; occurrence--) place = findTokenOutsideComments(source, cause.token, place + 1);
    return place >= 0 && place + cause.token.length <= limit ? place : -1;
}

/**
 * Returns the next place of a token in the code that is not inside a comment.
 * @param {string} source - the whole LaTeX code.
 * @param {string} token - the token.
 * @param {number} from - where the search starts.
 * @returns {number} the offset, -1 when there is none.
 */
function findTokenOutsideComments(source, token, from) {
    let place = source.indexOf(token, from);
    while (place >= 0 && COMMENT_BEFORE.test(source.slice(source.lastIndexOf('\n', place - 1) + 1, place))) place = source.indexOf(token, place + 1);
    return place;
}
