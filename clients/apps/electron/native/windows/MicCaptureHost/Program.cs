// MicCaptureHost — the Windows microphone helper for Tilde.
//
// Protocol (the same one the macOS helper speaks):
//   --list-devices              JSON {"devices":[{id,label,isDefault}]} on stdout, no engine
//   --sample-rate <hz>          default 48000
//   --device <id|default>       exactly that WASAPI capture endpoint
//   --low-latency               event-driven capture for wake-word detection
//   --encode-recording <wav> <m4a>
//   stdout: raw Int16 LE mono frames at the requested rate, nothing else
//   stderr: one JSON line per event: {"event":"ready"|"warning"|"error",...}
//   stdin:  EOF (or SIGTERM) means stop; exit 0 after the engine is torn down
//   exit 2: audio engine failure
//   exit 3: microphone access denied by Windows
//
// Shared-mode WASAPI delivers the device mix format (usually 48 kHz float
// stereo). The helper downmixes, resamples to the requested rate, and sends
// 16-bit mono PCM; the parent mixes it with the system tap sample for sample.

using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using NAudio.CoreAudioApi;
using NAudio.Wave;
using NAudio.Wave.SampleProviders;

namespace MicCaptureHost;

internal static class Program
{
    private const int DefaultSampleRate = 48_000;
    private const int ExitEngineFailure = 2;
    private const int ExitMicrophoneDenied = 3;
    private static readonly object StdoutLock = new();
    private static volatile bool _stopping;
    private static volatile bool _failed;

    private static int Main(string[] args)
    {
        try
        {
            var options = Options.Parse(args);
            if (options.ListDevices) return ListDevices();
            if (options.Encode is { } encode) return EncodeRecording(encode.Input, encode.Output);
            return Capture(options);
        }
        catch (Exception error)
        {
            Emit("error", new { message = IsDenied(error) ? "microphone_denied" : error.Message });
            return IsDenied(error) ? ExitMicrophoneDenied : ExitEngineFailure;
        }
    }

    private static int ListDevices()
    {
        using var enumerator = new MMDeviceEnumerator();
        string? defaultId = null;
        try
        {
            using var fallback = enumerator.GetDefaultAudioEndpoint(DataFlow.Capture, Role.Multimedia);
            defaultId = fallback.ID;
        }
        catch (COMException)
        {
            // No default microphone; the list is still useful.
        }

        var devices = enumerator
            .EnumerateAudioEndPoints(DataFlow.Capture, DeviceState.Active)
            .Select(device => new
            {
                id = Clamp(device.ID),
                label = Clamp(
                    string.IsNullOrWhiteSpace(device.FriendlyName)
                        ? "Microphone"
                        : device.FriendlyName
                ),
                isDefault = device.ID == defaultId,
            })
            .ToArray();

        WriteStdout(JsonSerializer.Serialize(new { devices }));
        return 0;
    }

    private static int Capture(Options options)
    {
        using var enumerator = new MMDeviceEnumerator();
        using var device = FindDevice(enumerator, options.Device);
        using var capture = options.LowLatency
            ? new WasapiCapture(device, true, 30)
            : new WasapiCapture(device);
        var buffered = new BufferedWaveProvider(capture.WaveFormat)
        {
            BufferDuration = TimeSpan.FromSeconds(4),
            DiscardOnBufferOverflow = true,
            ReadFully = false,
        };

        capture.DataAvailable += (_, eventArgs) =>
        {
            if (!_stopping && eventArgs.BytesRecorded > 0)
                buffered.AddSamples(eventArgs.Buffer, 0, eventArgs.BytesRecorded);
        };
        capture.RecordingStopped += (_, eventArgs) =>
        {
            if (eventArgs.Exception is { } error)
            {
                _failed = true;
                Emit("error", new { message = IsDenied(error) ? "microphone_denied" : error.Message });
            }

            _stopping = true;
        };

        var pipeline = BuildPipeline(buffered, options.SampleRate);
        var reader = new Thread(() => Pump(pipeline))
        {
            IsBackground = true,
            Name = "mic-pcm",
        };
        var stopWatch = new Thread(WaitForStop)
        {
            IsBackground = true,
            Name = "mic-stdin",
        };
        reader.Start();
        stopWatch.Start();

        try
        {
            capture.StartRecording();
        }
        catch (Exception error)
        {
            Emit("error", new { message = IsDenied(error) ? "microphone_denied" : error.Message });
            return IsDenied(error) ? ExitMicrophoneDenied : ExitEngineFailure;
        }

        if (!_stopping) Emit("ready");

        while (!_stopping) Thread.Sleep(50);

        try
        {
            capture.StopRecording();
        }
        catch (Exception)
        {
            // The endpoint was already removed or stopped.
        }

        _stopping = true;
        reader.Join(TimeSpan.FromSeconds(2));
        return _failed ? ExitEngineFailure : 0;
    }

    private static MMDevice FindDevice(MMDeviceEnumerator enumerator, string id)
    {
        if (!string.IsNullOrEmpty(id) &&
            !string.Equals(id, "default", StringComparison.OrdinalIgnoreCase))
        {
            foreach (var device in enumerator.EnumerateAudioEndPoints(DataFlow.Capture, DeviceState.Active))
            {
                if (device.ID == id) return device;
                device.Dispose();
            }

            throw new InvalidOperationException("The selected microphone is not available.");
        }

        return enumerator.GetDefaultAudioEndpoint(DataFlow.Capture, Role.Multimedia);
    }

    private static IWaveProvider BuildPipeline(IWaveProvider source, int sampleRate)
    {
        ISampleProvider samples = source.ToSampleProvider();
        if (samples.WaveFormat.Channels > 1) samples = new DownmixSampleProvider(samples);
        if (samples.WaveFormat.SampleRate != sampleRate)
            samples = new WdlResamplingSampleProvider(samples, sampleRate);
        return new SampleToWaveProvider16(samples);
    }

    private static void Pump(IWaveProvider pcm16)
    {
        var buffer = new byte[16 * 1024];
        using var stdout = Console.OpenStandardOutput();
        while (!_stopping)
        {
            int read;
            try
            {
                read = pcm16.Read(buffer, 0, buffer.Length);
            }
            catch (Exception error)
            {
                _failed = true;
                Emit("error", new { message = error.Message });
                return;
            }

            if (read <= 0)
            {
                Thread.Sleep(5);
                continue;
            }

            try
            {
                lock (StdoutLock)
                {
                    stdout.Write(buffer, 0, read);
                    stdout.Flush();
                }
            }
            catch (IOException)
            {
                // The parent closed the pipe: stop as quietly as EOF on stdin.
                _stopping = true;
                return;
            }
        }
    }

    private static void WaitForStop()
    {
        try
        {
            using var stdin = Console.OpenStandardInput();
            var buffer = new byte[256];
            while (stdin.Read(buffer, 0, buffer.Length) > 0)
            {
                // The protocol sends no commands; everything until EOF is ignored.
            }
        }
        catch (IOException)
        {
            // The pipe is gone, which is also a stop.
        }

        _stopping = true;
    }

    private static int EncodeRecording(string input, string output)
    {
        using var reader = new WaveFileReader(input);
        MediaFoundationEncoder.EncodeToAac(reader, output, 96_000);
        return 0;
    }

    private static void Emit(string eventName, object? fields = null)
    {
        var payload = fields is null
            ? new JsonObject()
            : JsonSerializer.SerializeToNode(fields)!.AsObject();
        payload["event"] = eventName;
        Console.Error.WriteLine(payload.ToJsonString());
        Console.Error.Flush();
    }

    private static void WriteStdout(string text)
    {
        var bytes = Encoding.UTF8.GetBytes(text);
        using var stdout = Console.OpenStandardOutput();
        stdout.Write(bytes, 0, bytes.Length);
        stdout.Flush();
    }

    private static string Clamp(string value) =>
        value.Length <= 400 ? value : value[..400];

    private static bool IsDenied(Exception error) =>
        error is UnauthorizedAccessException ||
        (error is COMException com && (uint)com.HResult == 0x80070005);

    private sealed class DownmixSampleProvider : ISampleProvider
    {
        private readonly ISampleProvider _source;
        private float[] _scratch = [];

        public DownmixSampleProvider(ISampleProvider source)
        {
            _source = source;
            WaveFormat = WaveFormat.CreateIeeeFloatWaveFormat(
                source.WaveFormat.SampleRate,
                1
            );
        }

        public WaveFormat WaveFormat { get; }

        public int Read(float[] buffer, int offset, int count)
        {
            var channels = _source.WaveFormat.Channels;
            var needed = count * channels;
            if (_scratch.Length < needed) _scratch = new float[needed];
            var read = _source.Read(_scratch, 0, needed);
            var frames = read / channels;
            for (var frame = 0; frame < frames; frame++)
            {
                var sum = 0f;
                for (var channel = 0; channel < channels; channel++)
                    sum += _scratch[frame * channels + channel];
                buffer[offset + frame] = sum / channels;
            }

            return frames;
        }
    }

    private sealed class Options
    {
        public bool ListDevices { get; set; }
        public bool LowLatency { get; set; }
        public int SampleRate { get; set; } = DefaultSampleRate;
        public string Device { get; set; } = "default";
        public (string Input, string Output)? Encode { get; set; }

        public static Options Parse(string[] args)
        {
            var options = new Options();
            for (var index = 0; index < args.Length; index++)
            {
                switch (args[index])
                {
                    case "--list-devices":
                        options.ListDevices = true;
                        break;
                    case "--low-latency":
                        options.LowLatency = true;
                        break;
                    case "--sample-rate" when index + 1 < args.Length &&
                                               int.TryParse(args[index + 1], out var rate):
                        options.SampleRate = Math.Clamp(rate, 8_000, 192_000);
                        index++;
                        break;
                    case "--device" when index + 1 < args.Length:
                        options.Device = args[index + 1];
                        index++;
                        break;
                    case "--encode-recording" when index + 2 < args.Length:
                        options.Encode = (args[index + 1], args[index + 2]);
                        index += 2;
                        break;
                }
            }

            return options;
        }
    }
}
