using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Web.Script.Serialization;

namespace IsletHelper
{
    static class Output
    {
        static readonly object Gate = new object();
        static readonly JavaScriptSerializer Serializer = new JavaScriptSerializer();
        static readonly TextWriter Writer = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true };

        public static void Send(Dictionary<string, object> message)
        {
            var line = Serializer.Serialize(message);
            lock (Gate)
            {
                Writer.WriteLine(line);
            }
        }

        public static void Send(string type)
        {
            Send(new Dictionary<string, object> { { "type", type } });
        }
    }
}
