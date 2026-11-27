using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Automation.Text;

namespace IsletHelper
{
    static class TerminalInput
    {
        const int MaxLines = 12;
        const int LineChars = 600;
        const string Rules = "─━═╌-";
        static readonly Regex Prompt = new Regex(@"^\s*(?:│\s*)?(?:[❯›]|(?<=│\s*)>)\s?");
        static readonly Regex Menu = new Regex(@"^\d+\.\s");
        static readonly Regex Spaces = new Regex(@"\s+");

        public static string Read(AutomationElement element, ref Rect bounds, out string reason)
        {
            reason = null;
            object pattern;
            if (!element.TryGetCurrentPattern(TextPattern.Pattern, out pattern))
            {
                reason = "terminal-no-text";
                return null;
            }
            var selection = ((TextPattern)pattern).GetSelection();
            if (selection.Length == 0)
            {
                reason = "terminal-no-caret";
                return null;
            }

            var caret = selection[0].Clone();
            caret.ExpandToEnclosingUnit(TextUnit.Line);
            var lines = new List<string> { LineText(caret) };
            var top = caret;
            while (!Prompt.IsMatch(lines[0]) && lines.Count < MaxLines)
            {
                var above = Neighbour(top, -1);
                if (above == null) break;
                var line = LineText(above);
                if (IsRule(line) || line.Trim().Length == 0) break;
                lines.Insert(0, line);
                top = above;
            }

            if (!Prompt.IsMatch(lines[0]))
            {
                reason = "terminal-no-prompt";
                return null;
            }
            var first = Prompt.Replace(lines[0], "", 1).TrimEnd('│', ' ');
            if (Menu.IsMatch(first))
            {
                reason = "terminal-menu";
                return null;
            }

            var parts = new[] { first }.Concat(lines.Skip(1).Select(line => line.Trim().Trim('│').Trim()));
            var text = Spaces.Replace(string.Join(" ", parts), " ").Trim();
            bounds = LineBounds(caret, bounds);
            return text;
        }

        static TextPatternRange Neighbour(TextPatternRange range, int direction)
        {
            var next = range.Clone();
            if (next.Move(TextUnit.Line, direction) == 0) return null;
            next.ExpandToEnclosingUnit(TextUnit.Line);
            return next;
        }

        static string LineText(TextPatternRange range)
        {
            return range.GetText(LineChars).TrimEnd('\r', '\n', ' ');
        }

        static bool IsRule(string line)
        {
            var trimmed = line.Trim();
            return trimmed.Length >= 10 && trimmed.All(letter => Rules.IndexOf(letter) >= 0);
        }

        static Rect LineBounds(TextPatternRange line, Rect control)
        {
            var rects = line.GetBoundingRectangles().Where(rect => !rect.IsEmpty && rect.Height > 0).ToArray();
            if (rects.Length == 0) return control;
            var row = rects[rects.Length - 1];
            return new Rect(control.Left, row.Top, control.Width, row.Height);
        }
    }
}
