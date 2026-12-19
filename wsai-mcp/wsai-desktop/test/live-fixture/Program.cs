using System.Drawing;
using System.Windows.Forms;

Application.EnableVisualStyles();
Application.Run(new TestWindow());

sealed class TestWindow : Form
{
    private const int WsExNoActivate = 0x08000000;
    private readonly TextBox input;
    private readonly Label result;
    private readonly Label activations;
    private int activationCount;

    protected override bool ShowWithoutActivation => true;
    protected override CreateParams CreateParams
    {
        get
        {
            var parameters = base.CreateParams;
            parameters.ExStyle |= WsExNoActivate;
            return parameters;
        }
    }

    public TestWindow()
    {
        Text = "WSAI Desktop Live Fixture";
        Name = "WsaiLiveFixture";
        StartPosition = FormStartPosition.Manual;
        Location = new Point(-20000, -20000);
        Size = new Size(330, 190);
        ShowInTaskbar = false;

        input = new TextBox { Name = "InputField", AccessibleName = "InputField", Text = "before", Location = new Point(20, 20), Width = 260 };
        var apply = new Button { Name = "ApplyButton", AccessibleName = "ApplyButton", Text = "Apply", Location = new Point(20, 55), Width = 110 };
        result = new Label { Name = "ResultLabel", Text = "waiting", Location = new Point(20, 95), Width = 260 };
        activations = new Label { Name = "ActivationLabel", Text = "Activations=0", Location = new Point(20, 120), Width = 260 };
        apply.Click += (_, _) => result.Text = input.Text;
        Activated += (_, _) => activations.Text = $"Activations={++activationCount}";
        Controls.AddRange([input, apply, result, activations]);
    }
}
