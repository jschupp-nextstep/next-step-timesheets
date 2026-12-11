import { useState } from 'react'
import { useLogin } from '@refinedev/core'
import { Button, Card, Divider, Form, Input, Typography } from 'antd'
import { Link } from 'react-router'

type LoginVariables = { email: string; password?: string; magicLink?: boolean; otpCode?: string }

export const Login = () => {
  const { mutate: login, isPending } = useLogin<LoginVariables>()
  const [magicLinkForm] = Form.useForm<{ email: string }>()
  // Email the sign-in email went to; shows the code box.
  const [sentTo, setSentTo] = useState<string | null>(null)

  return (
    <div style={{ display: 'flex', justifyContent: 'center', padding: '48px 16px' }}>
      <Card style={{ width: '100%', maxWidth: 380 }}>
        <Typography.Title level={3} style={{ textAlign: 'center' }}>
          Sign in to your account
        </Typography.Title>

        {sentTo ? (
          <>
            <Typography.Paragraph>
              We emailed <strong>{sentTo}</strong>. Enter the code from that email here, or tap the link
              in it.
            </Typography.Paragraph>
            <Form<{ code: string }>
              layout="vertical"
              onFinish={(values) => login({ email: sentTo, otpCode: values.code })}
            >
              <Form.Item
                label="Code"
                name="code"
                rules={[{ required: true, pattern: /^\s*\d{6,8}\s*$/, message: 'Enter the code from the email' }]}
              >
                <Input inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={10} placeholder="123456" />
              </Form.Item>
              <Form.Item>
                <Button type="primary" htmlType="submit" block loading={isPending}>
                  Sign in
                </Button>
              </Form.Item>
            </Form>
            <div style={{ textAlign: 'center' }}>
              <Button type="link" onClick={() => setSentTo(null)}>
                Use a different email, or send a new one
              </Button>
            </div>
          </>
        ) : (
          <>
            <Form
              form={magicLinkForm}
              layout="vertical"
              onFinish={(values) =>
                login({ email: values.email, magicLink: true }, { onSuccess: (r) => r.success && setSentTo(values.email) })
              }
            >
              <Form.Item label="Email" name="email" rules={[{ required: true, type: 'email' }]}>
                <Input placeholder="you@example.com" inputMode="email" autoComplete="email" />
              </Form.Item>
              <Form.Item>
                <Button type="primary" block loading={isPending} htmlType="submit">
                  Email me a sign-in code
                </Button>
              </Form.Item>
            </Form>

            <Divider>or use a password</Divider>

            <Form<LoginVariables> layout="vertical" onFinish={(values) => login(values)}>
              <Form.Item label="Email" name="email" rules={[{ required: true, type: 'email' }]}>
                <Input autoComplete="username" />
              </Form.Item>
              <Form.Item label="Password" name="password" rules={[{ required: true }]}>
                <Input.Password autoComplete="current-password" />
              </Form.Item>
              <Form.Item>
                <Button htmlType="submit" block loading={isPending}>
                  Sign in
                </Button>
              </Form.Item>
            </Form>
            <div style={{ textAlign: 'center' }}>
              <Link to="/forgot-password">Forgot password?</Link>
            </div>
          </>
        )}
      </Card>
    </div>
  )
}
